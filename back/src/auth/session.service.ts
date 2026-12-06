import { randomBytes, createHash } from 'node:crypto';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '../../generated/prisma/client.js';
import type { UserRole } from '../../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { absoluteSessionDeadline, accessSeconds, activityInterval, liveSession, sessionPolicy } from './session-policy.js';

export const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
export const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Principal = { userId: string; sessionId: string; role: UserRole };

export function opaqueToken() {
  return randomBytes(32).toString('base64url');
}

export function tokenHash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Point de sérialisation d'un compte. Connexion, rafraîchissement, changements de rôle ou de statut,
 * consommation de jetons et révocations prennent ce verrou de ligne AVANT de relire l'état du compte :
 * deux opérations concurrentes sur un même compte s'exécutent donc l'une après l'autre et la seconde
 * voit le résultat validé de la première (niveau READ COMMITTED, nouvelle lecture après le verrou).
 */
export async function lockUser(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${id}::uuid FOR UPDATE`;
}

@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  async create(tx: Prisma.TransactionClient, userId: string, persistent = false) {
    const { role } = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { role: true } });
    const refreshToken = opaqueToken();
    const now = new Date(Date.now());
    const expiresAt = new Date(now.getTime() + sessionPolicy(role, persistent).maximum);
    const session = await tx.session.create({
      data: {
        userId,
        createdAt: now,
        lastActivityAt: now,
        persistent,
        expiresAt,
        refreshTokens: {
          create: { tokenHash: tokenHash(refreshToken), createdAt: now, expiresAt },
        },
      },
      select: { id: true, expiresAt: true, persistent: true },
    });
    return { userId, session, refreshToken };
  }

  async access(userId: string, sessionId: string) {
    return {
      accessToken: await this.jwt.signAsync(
        { sub: userId, sid: sessionId, purpose: 'access' },
        {
          audience: 'projetassos-api',
          expiresIn: accessSeconds,
        },
      ),
      tokenType: 'Bearer',
      expiresIn: accessSeconds,
    };
  }

  async authenticate(header?: string): Promise<Principal> {
    const match = header?.match(/^Bearer ([A-Za-z0-9_.-]+)$/i);
    if (!match || match[1].length > 2048) throw new UnauthorizedException();

    let payload: { sub?: string; sid?: string; purpose?: string };
    try {
      payload = await this.jwt.verifyAsync(match[1], {
        audience: 'projetassos-api',
        algorithms: ['HS256'],
      });
    } catch {
      throw new UnauthorizedException();
    }
    if (
      payload.purpose !== 'access' ||
      !payload.sub ||
      !payload.sid ||
      !uuidPattern.test(payload.sub) ||
      !uuidPattern.test(payload.sid)
    ) {
      throw new UnauthorizedException();
    }
    return this.assertLive(this.prisma, payload.sub, payload.sid);
  }

  /**
   * Un JWT valide ne suffit pas. La session, le statut du compte et le rôle sont relus
   * en base à chaque requête, si bien qu'une révocation, une suspension ou un changement de rôle prend
   * effet immédiatement, sans attendre l'expiration du jeton d'accès.
   */
  async assertLive(
    tx: Prisma.TransactionClient,
    userId: string,
    sessionId: string,
  ): Promise<Principal> {
    const session = await this.requireLiveSession(tx, userId, sessionId, new Date(Date.now()));
    return { userId, sessionId, role: session.user.role };
  }

  private async requireLiveSession(tx: Prisma.TransactionClient, userId: string, sessionId: string, now: Date) {
    const session = await tx.session.findFirst({
      where: {
        id: sessionId,
        userId,
        revokedAt: null,
        expiresAt: { gt: now },
        user: { status: 'ACTIVE', passwordSetupPending: false },
      },
      select: { createdAt: true, expiresAt: true, lastActivityAt: true, persistent: true, user: { select: { role: true } } },
    });
    if (!session || !liveSession(session, session.user.role, now)) throw new UnauthorizedException();
    return session;
  }

  async timing({ userId, sessionId }: Principal) {
    const now = new Date(Date.now());
    const session = await this.requireLiveSession(this.prisma, userId, sessionId, now);
    return {
      sessionId,
      now: now.getTime(),
      absoluteExpiresAt: absoluteSessionDeadline(session, session.user.role),
      inactivityExpiresAt: session.lastActivityAt!.getTime() + sessionPolicy(session.user.role, session.persistent).inactivity,
    };
  }

  recordActivity({ userId, sessionId }: Principal) {
    return this.prisma.$transaction(async tx => {
      await lockUser(tx, userId);
      const now = new Date(Date.now());
      const session = await this.requireLiveSession(tx, userId, sessionId, now);
      if (session.lastActivityAt && now.getTime() - session.lastActivityAt.getTime() < activityInterval) return;
      await tx.session.update({ where: { id: sessionId }, data: { lastActivityAt: now } });
      await tx.user.update({ where: { id: userId }, data: { lastActiveAt: now } });
    });
  }

  async rotate(refreshToken?: string) {
    if (!refreshToken || !tokenPattern.test(refreshToken))
      throw new UnauthorizedException();
    const hash = tokenHash(refreshToken);
    const match = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hash },
      select: { session: { select: { userId: true } } },
    });
    if (!match) throw new UnauthorizedException();
    // Cette première lecture, hors verrou, sert seulement à savoir quel compte verrouiller.
    // Toutes les décisions sont prises plus bas, sur une relecture faite sous le verrou du compte.
    const { userId } = match.session;
    const result = await this.prisma.$transaction(async (tx) => {
      await lockUser(tx, userId);
      const token = await tx.refreshToken.findUnique({
        where: { tokenHash: hash },
        include: {
          session: {
            include: {
              user: { select: { status: true, passwordSetupPending: true, role: true } },
            },
          },
        },
      });
      const now = new Date(Date.now());
      if (
        !token ||
        token.session.revokedAt ||
        !liveSession(token.session, token.session.user.role, now) ||
        token.session.user.status !== 'ACTIVE' ||
        token.session.user.passwordSetupPending
      )
        return null;

      // Une réutilisation révoque la session entière. La révocation est validée avant le retour HTTP.
      if (token.consumedAt) {
        await this.revoke(tx, userId, token.sessionId);
        return null;
      }
      if (token.revokedAt || token.expiresAt <= now) return null;

      const next = opaqueToken();
      const session = {
        id: token.sessionId,
        expiresAt: new Date(absoluteSessionDeadline(token.session, token.session.user.role)),
        persistent: token.session.persistent,
      };
      await tx.refreshToken.update({
        where: { id: token.id },
        data: { consumedAt: now },
      });
      await tx.refreshToken.create({
        data: {
          sessionId: token.sessionId,
          tokenHash: tokenHash(next),
          createdAt: now,
          expiresAt: session.expiresAt,
        },
      });
      return { userId, session, refreshToken: next };
    });
    if (!result) throw new UnauthorizedException();
    return result;
  }

  async revoke(
    tx: Prisma.TransactionClient,
    userId: string,
    scope?: string | { except: string },
  ) {
    const now = new Date(Date.now());
    // Seuls les jetons encore utilisables sont marqués révoqués. Un jeton déjà consommé garde sa date de
    // consommation : c'est elle qui signale une réutilisation dans rotate() et déclenche la révocation complète.
    const sessions = {
      userId,
      id: typeof scope === 'string' ? scope : scope && { not: scope.except },
    };
    await tx.session.updateMany({
      where: { ...sessions, revokedAt: null },
      data: { revokedAt: now },
    });
    await tx.refreshToken.updateMany({
      where: { session: sessions, revokedAt: null, consumedAt: null },
      data: { revokedAt: now },
    });
  }

  list(principal: Principal) {
    const now = new Date(Date.now());
    return this.prisma.session
      .findMany({
        where: {
          userId: principal.userId,
          revokedAt: null,
          expiresAt: { gt: now },
          lastActivityAt: { not: null },
        },
        select: { id: true, createdAt: true, expiresAt: true, lastActivityAt: true, persistent: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      })
      .then((sessions) =>
        sessions.filter(session => liveSession(session, principal.role, now)).map(session => ({
          id: session.id,
          createdAt: session.createdAt,
          expiresAt: new Date(absoluteSessionDeadline(session, principal.role)),
          current: session.id === principal.sessionId,
        })),
      );
  }

  async revokeFromPrincipal(principal: Principal, scope?: string | { except: string }) {
    await this.prisma.$transaction(async (tx) => {
      await lockUser(tx, principal.userId);
      await this.assertLive(tx, principal.userId, principal.sessionId);
      await this.revoke(tx, principal.userId, scope);
    });
  }
}
