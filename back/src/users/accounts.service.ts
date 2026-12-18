import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccountTokenPurpose, User } from '../../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { RuntimeConfig } from '../config/runtime.module.js';
import type {
  AccountListQuery,
  AdminProfileDto,
  ChangeRoleDto,
  ChangeStatusDto,
  CompletePasswordDto,
  InviteDto,
} from '../auth/auth.dto.js';
import { hashPassword } from '../auth/auth.service.js';
import { accountLinkMinutes, AccountLinksService } from '../auth/account-links.service.js';
import {
  lockUser,
  opaqueToken,
  SessionService,
  tokenHash,
} from '../auth/session.service.js';
import type { Principal } from '../auth/session.service.js';
import {
  removeAvatarFile,
  removeAvatarRecord,
} from '../profiles/avatar-files.js';

import { presentAvatar, profileFields } from '../profiles/profile-avatar.js';
import { containsText, pageWindow, searchTerms } from '../pagination.js';
import { detachOnEmailChange, unsubscribeOnAccountDeletion } from '../newsletter/newsletter-accounts.js';
import { lockAdvisory } from '../prisma/advisory-locks.js';
import { RetryLaterError } from '../retry-later.error.js';

const operationalAdmin = {
  role: 'ADMIN',
  status: 'ACTIVE',
  passwordSetupPending: false,
} satisfies Prisma.UserWhereInput;
const passwordLinkCooldownMs = 60_000;
// Délai minimal entre deux invitations effectivement émises pour un même compte.
const invitationResendCooldownMs = 60_000;
const accountFields = {
  id: true,
  email: true,
  role: true,
  status: true,
  createdAt: true,
  lastActiveAt: true,
  passwordHash: true,
  googleId: true,
  passwordSetupPending: true,
  profile: { select: profileFields },
} satisfies Prisma.UserSelect;

function canSetFirstPassword(
  user: Pick<User, 'googleId' | 'passwordHash' | 'passwordSetupPending'>,
) {
  return !!user.googleId && !user.passwordHash && !user.passwordSetupPending;
}

function presentAccount(
  account: Prisma.UserGetPayload<{ select: typeof accountFields }>,
) {
  return {
    id: account.id,
    email: account.email,
    role: account.role,
    status: account.status,
    createdAt: account.createdAt,
    lastActiveAt: account.lastActiveAt,
    invitationPending: account.passwordSetupPending,
    firstName: account.profile?.firstName ?? '',
    lastName: account.profile?.lastName ?? '',
    avatar: account.profile
      ? presentAvatar(account.id, account.profile)
      : { kind: 'DEFAULT' },
    authMethods: [
      ...(account.passwordHash ? ['password'] : []),
      ...(account.googleId ? ['google'] : []),
    ],
  };
}


@Injectable()
export class AccountsService {
  private readonly logger = new Logger(AccountsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly mail: AccountLinksService,
    private readonly config: RuntimeConfig,
  ) {}

  list(query: AccountListQuery) {
    // Chaque mot doit figurer dans le prénom, le nom ou l'adresse : « jean dup » retrouve Jean Dupont.
    const where: Prisma.UserWhereInput = {
      ...(query.role ? { role: query.role } : {}),
      ...(query.status ? { status: query.status } : {}),
      AND: searchTerms(query.q).map((term) => ({
        OR: [
          { email: containsText(term) },
          { profile: { firstName: containsText(term) } },
          { profile: { lastName: containsText(term) } },
        ],
      })),
    };
    return this.prisma.$transaction(
      async (tx) => {
        // Requêtes successives dans la même transaction REPEATABLE READ : un seul instantané pour
        // le total, la page servie et ses lignes, même si des comptes changent entre-temps.
        const overall = await tx.user.count();
        const total = await tx.user.count({ where });
        const { meta, skip, take } = pageWindow(total, query);
        const accounts = await tx.user.findMany({
          where,
          select: accountFields,
          // Ordre alphabétique de l'ancienne liste, départagé par l'identifiant pour une pagination stable.
          orderBy: [{ profile: { lastName: 'asc' } }, { profile: { firstName: 'asc' } }, { id: 'asc' }],
          skip,
          take,
        });
        return { accounts: accounts.map(presentAccount), ...meta, totals: { tous: overall } };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  async detail(id: string) {
    const account = await this.prisma.user.findUnique({
      where: { id },
      select: {
        ...accountFields,
        accountTokens: {
          where: {
            purpose: 'EMAIL_CHANGE',
            expiresAt: { gt: new Date() },
            consumedAt: null,
            revokedAt: null,
          },
          select: { newEmail: true },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
        _count: {
          select: {
            comments: {
              where: { status: 'PUBLISHED', article: { status: 'PUBLISHED' } },
            },
          },
        },
      },
    });
    if (!account) throw new NotFoundException();
    const isLastAdmin =
      account.role === 'ADMIN' &&
      account.status === 'ACTIVE' &&
      !account.passwordSetupPending &&
      !(await this.prisma.user.count({
        where: { ...operationalAdmin, id: { not: id } },
      }));
    return {
      ...presentAccount(account),
      pendingEmail: account.accountTokens[0]?.newEmail ?? null,
      publicCommentCount: account._count.comments,
      isLastAdmin,
    };
  }

  async edit(actor: Principal, userId: string, dto: AdminProfileDto) {
    const token = await this.prisma.$transaction(async (tx) => {
      await this.authorize(tx, actor, userId, true);
      const account = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: {
          email: true,
          passwordSetupPending: true,
          profile: { select: { firstName: true, lastName: true } },
        },
      });
      const names = { firstName: dto.firstName, lastName: dto.lastName };
      if (
        account.profile?.firstName !== names.firstName ||
        account.profile?.lastName !== names.lastName
      ) {
        await tx.profile.upsert({
          where: { userId },
          create: { userId, ...names },
          update: names,
        });
        await this.log(
          tx,
          actor.userId,
          userId,
          'UPDATE',
          'Informations de profil modifiées.',
        );
      }
      return dto.email && dto.email !== account.email
        ? this.prepareEmailChange(tx, userId, account, dto.email, actor.userId)
        : null;
    });
    if (!token || !dto.email)
      return {
        emailConfirmationRequested: false,
        emailConfirmationSent: false,
      };
    try {
      await this.mail.send(dto.email, 'EMAIL_CHANGE', token);
      return { emailConfirmationRequested: true, emailConfirmationSent: true };
    } catch (error) {
      if (!(error instanceof ServiceUnavailableException)) throw error;
      return { emailConfirmationRequested: true, emailConfirmationSent: false };
    }
  }

  async resetAvatar(actor: Principal, userId: string) {
    const path = await this.prisma.$transaction(async (tx) => {
      await this.authorize(tx, actor, userId, true);
      const profile = await tx.profile.findUniqueOrThrow({
        where: { userId },
        select: { avatarMediaId: true, avatarKind: true },
      });
      if (profile.avatarKind === 'DEFAULT' && !profile.avatarMediaId) return;
      await tx.profile.update({
        where: { userId },
        data: {
          avatarKind: 'DEFAULT',
          avatarPreset: null,
          avatarMediaId: null,
        },
      });
      const photoRemoved = Boolean(profile.avatarMediaId);
      await this.log(
        tx,
        actor.userId,
        userId,
        'UPDATE',
        photoRemoved
          ? 'Photo de profil retirée par l’administration ; avatar par défaut rétabli.'
          : 'Avatar remplacé par l’avatar par défaut.',
      );
      // La notification n'est créée que si une photo personnelle a réellement été retirée, dans la même
      // transaction que le retrait : un échec ou un rollback n'en laisse aucune trace.
      if (photoRemoved)
        await tx.notification.create({
          data: {
            userId,
            type: 'MODERATION',
            title: 'Photo de profil retirée',
            message: 'Votre photo de profil a été retirée par l’administration.',
          },
        });
      return removeAvatarRecord(tx, profile.avatarMediaId);
    });
    await removeAvatarFile(this.config.avatarDirectory, path);
  }

  requestReset(email: string) {
    this.mail.assertConfigured();
    // Répondre avant toute recherche et tout envoi pour garder le même délai HTTP.
    void this.sendReset(email).catch(() =>
      this.logger.warn('Une demande de réinitialisation a échoué.'),
    );
  }

  private async sendReset(email: string) {
    const candidate = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (!candidate) return;

    const token = await this.prisma.$transaction(async (tx) => {
      await lockUser(tx, candidate.id);
      const user = await tx.user.findUnique({ where: { id: candidate.id } });
      if (
        user?.email !== email ||
        user.status !== 'ACTIVE' ||
        user.passwordSetupPending ||
        !user.passwordHash
      )
        return;
      if (await this.hasRecentPasswordLink(tx, user.id)) return;
      return this.issue(tx, user.id, 'PASSWORD_RESET');
    });
    if (token) await this.mail.send(email, 'PASSWORD_RESET', token);
  }

  async requestFirstPassword(principal: Principal) {
    this.mail.assertConfigured();
    const { email, token } = await this.prisma.$transaction(async (tx) => {
      await this.authorize(tx, principal, principal.userId, false);
      const user = await tx.user.findUniqueOrThrow({
        where: { id: principal.userId },
      });
      if (!canSetFirstPassword(user)) throw new ConflictException();

      if (await this.hasRecentPasswordLink(tx, user.id))
        throw new HttpException('', HttpStatus.TOO_MANY_REQUESTS);
      return {
        email: user.email,
        token: await this.issue(tx, user.id, 'PASSWORD_RESET'),
      };
    });
    await this.mail.send(email, 'FIRST_PASSWORD', token);
  }

  private async hasRecentPasswordLink(tx: Prisma.TransactionClient, userId: string) {
    // Sous le verrou utilisateur, le jeton réserve le délai dès sa création, même si le relais SMTP échoue.
    return !!(await tx.accountToken.findFirst({
      where: {
        userId,
        purpose: 'PASSWORD_RESET',
        createdAt: { gt: new Date(Date.now() - passwordLinkCooldownMs) },
      },
      select: { id: true },
    }));
  }

  async requestEmailChange(
    principal: Principal,
    userId: string,
    newEmail: string,
    admin = false,
  ) {
    this.mail.assertConfigured();
    const token = await this.prisma.$transaction(async (tx) => {
      await this.authorize(tx, principal, userId, admin);
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      if (user.email === newEmail) return null;
      return this.prepareEmailChange(
        tx,
        userId,
        user,
        newEmail,
        admin ? principal.userId : undefined,
      );
    });
    if (token) await this.mail.send(newEmail, 'EMAIL_CHANGE', token);
  }

  private async prepareEmailChange(
    tx: Prisma.TransactionClient,
    userId: string,
    account: { passwordSetupPending: boolean },
    newEmail: string,
    adminId?: string,
  ) {
    this.mail.assertConfigured();
    if (
      account.passwordSetupPending ||
      (await tx.user.findUnique({
        where: { email: newEmail },
        select: { id: true },
      }))
    ) {
      throw new ConflictException();
    }
    const token = await this.issue(tx, userId, 'EMAIL_CHANGE', newEmail);
    if (adminId)
      await this.log(
        tx,
        adminId,
        userId,
        'UPDATE',
        'Confirmation d’un changement d’adresse demandée.',
      );
    return token;
  }

  async confirmEmail(token: string) {
    await this.consume('EMAIL_CHANGE', token, async (tx, accountToken) => {
      if (!accountToken.newEmail) throw new BadRequestException();
      await tx.user.update({
        where: { id: accountToken.userId },
        data: { email: accountToken.newEmail },
      });
      // L'abonnement newsletter reste sur l'ancienne adresse : jamais de transfert automatique.
      await detachOnEmailChange(tx, accountToken.userId);
      await tx.accountToken.updateMany({
        where: {
          userId: accountToken.userId,
          purpose: 'PASSWORD_RESET',
          consumedAt: null,
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });
      await this.notify(
        tx,
        accountToken.userId,
        'Votre adresse e-mail a été modifiée.',
      );
    });
  }

  async completePassword(
    purpose: 'INVITATION' | 'PASSWORD_RESET' | 'FIRST_PASSWORD',
    dto: CompletePasswordDto,
  ) {
    if (dto.password !== dto.passwordConfirmation)
      throw new BadRequestException();
    // Les deux parcours partagent le jeton de mot de passe et exigent des états de compte distincts.
    const tokenPurpose =
      purpose === 'FIRST_PASSWORD' ? 'PASSWORD_RESET' : purpose;
    // Argon2 est calculé hors de la transaction verrouillée. Le contrôle préalable évite ce calcul
    // pour un lien manifestement invalide ; consume() revalide tout sous verrou et consomme le jeton une seule fois.
    await this.assertTokenUsable(tokenPurpose, dto.token);
    const passwordHash = await hashPassword(dto.password);
    await this.consume(tokenPurpose, dto.token, async (tx, token) => {
      if (
        token.user.passwordSetupPending !== (purpose === 'INVITATION') ||
        (purpose === 'FIRST_PASSWORD' && !canSetFirstPassword(token.user)) ||
        (purpose === 'PASSWORD_RESET' && !token.user.passwordHash)
      )
        throw new BadRequestException();
      await tx.user.update({
        where: { id: token.userId },
        data: {
          passwordHash,
          passwordSetupPending: false,
          failedLoginCount: 0,
          loginBlockedUntil: null,
        },
      });
      await this.sessions.revoke(tx, token.userId);
      await this.notify(tx, token.userId, 'Votre mot de passe a été défini.');
    });
  }

  async invite(principal: Principal | null, dto: InviteDto) {
    this.mail.assertConfigured();
    const { userId, token } = await this.prisma.$transaction(async (tx) => {
      if (principal) {
        await this.authorize(tx, principal, principal.userId, true);
      } else {
        // Le premier compte administrateur est créé par une commande locale explicite.
        await lockAdvisory(tx, 'adminAccounts');
        if (dto.role !== 'ADMIN') throw new ConflictException();
      }
      const existing = await tx.user.findUnique({
        where: { email: dto.email },
        select: { id: true },
      });
      if (existing) {
        await lockUser(tx, existing.id);
        const pending = await tx.user.findFirst({
          where: {
            id: existing.id,
            email: dto.email,
            role: dto.role,
            status: 'ACTIVE',
            passwordSetupPending: true,
          },
          select: { id: true },
        });
        if (!pending) throw new ConflictException();
        if (principal)
          await this.log(
            tx,
            principal.userId,
            pending.id,
            'UPDATE',
            'Lien d’invitation renouvelé.',
          );
        return {
          userId: pending.id,
          token: await this.issue(tx, pending.id, 'INVITATION'),
        };
      }
      if (!principal && (await tx.user.count({ where: { role: 'ADMIN' } })))
        throw new ConflictException();
      const user = await tx.user.create({
        data: {
          email: dto.email,
          role: dto.role,
          passwordSetupPending: true,
          profile: {
            create: { firstName: dto.firstName, lastName: dto.lastName },
          },
        },
        select: { id: true },
      });
      if (principal)
        await this.log(
          tx,
          principal.userId,
          user.id,
          'CREATE',
          'Compte créé sur invitation.',
        );
      return {
        userId: user.id,
        token: await this.issue(tx, user.id, 'INVITATION'),
      };
    });
    await this.deliverInvitation(principal, userId, dto.email, token);
    return { id: userId };
  }

  /**
   * Renvoi d'une invitation par un administrateur, sur le compte existant (aucun second compte).
   * Sous le verrou du compte : relecture de l'état, contrôle du délai entre deux envois, révocation des
   * jetons d'invitation encore utilisables et création d'un nouveau jeton à usage unique.
   * Deux renvois simultanés sont sérialisés : le second constate le jeton créé par le premier et reçoit 429.
   */
  async resendInvitation(principal: Principal, userId: string) {
    this.mail.assertConfigured();
    const { email, token } = await this.prisma.$transaction(async (tx) => {
      await this.authorize(tx, principal, userId, true);
      const user = await tx.user.findUnique({ where: { id: userId } });
      if (!user) throw new NotFoundException();
      // Un compte activé, suspendu ou sans invitation en cours ne reçoit pas de lien de premier mot de passe.
      if (!user.passwordSetupPending || user.status !== 'ACTIVE') throw new ConflictException();
      const recent = await tx.accountToken.findFirst({
        where: {
          userId,
          purpose: 'INVITATION',
          revokedAt: null,
          createdAt: { gt: new Date(Date.now() - invitationResendCooldownMs) },
        },
        select: { createdAt: true },
        orderBy: { createdAt: 'desc' },
      });
      if (recent) {
        const seconds = Math.ceil((recent.createdAt.getTime() + invitationResendCooldownMs - Date.now()) / 1000);
        throw new RetryLaterError(
          seconds,
          `Une invitation vient d’être envoyée à ce compte. Vous pourrez la renvoyer dans ${seconds} s.`,
        );
      }
      await this.log(
        tx,
        principal.userId,
        userId,
        'UPDATE',
        'Lien d’invitation renouvelé ; les liens précédents sont révoqués.',
      );
      return {
        email: user.email,
        token: await this.issue(tx, userId, 'INVITATION'),
      };
    });
    await this.deliverInvitation(principal, userId, email, token);
    return { validityMinutes: accountLinkMinutes.INVITATION };
  }

  /**
   * Envoi après commit : un courriel ne peut pas être annulé par une transaction SQL.
   * Si le relais ne confirme pas l'envoi (refus, panne ou délai), le nouveau jeton est révoqué par une
   * transaction de compensation. Aucun lien d'état incertain ne reste valide, et l'administrateur peut
   * renvoyer immédiatement l'invitation, car un jeton révoqué ne compte pas dans le délai entre deux envois.
   */
  private async deliverInvitation(principal: Principal | null, userId: string, email: string, token: string) {
    try {
      const context = await this.prisma.$transaction(async (tx) => {
        // Lectures séquentielles : une transaction interactive s'exécute sur une seule connexion pg.
        // Un Promise.all y empilerait deux client.query() simultanés, mode déprécié qui disparaît
        // avec pg@9. La transaction est conservée pour ne rien changer à la cohérence des lectures.
        const profile = await tx.profile.findUnique({ where: { userId }, select: { firstName: true } });
        const association = await tx.association.findFirst({ select: { name: true }, orderBy: { createdAt: 'asc' } });
        return { firstName: profile?.firstName, association: association?.name };
      }).catch((error: unknown) => {
        // La personnalisation est facultative : l'invitation part quand même, sans prénom ni nom
        // d'association. On trace l'incident sans adresse, identifiant ni message d'erreur
        // (susceptibles de contenir des données personnelles) ; seul le code Prisma est utile.
        const code = error instanceof Prisma.PrismaClientKnownRequestError ? ` (${error.code})` : '';
        this.logger.warn(`Invitation envoyée sans personnalisation : contexte indisponible${code}.`);
        return {};
      });
      await this.mail.send(email, 'INVITATION', token, context);
    } catch (error) {
      if (!(error instanceof ServiceUnavailableException)) throw error;
      await this.prisma
        .$transaction(async (tx) => {
          await lockUser(tx, userId);
          const revoked = await tx.accountToken.updateMany({
            where: { tokenHash: tokenHash(token), consumedAt: null, revokedAt: null },
            data: { revokedAt: new Date() },
          });
          if (revoked.count && principal)
            await this.log(
              tx,
              principal.userId,
              userId,
              'UPDATE',
              'Envoi du lien d’invitation non confirmé par le relais SMTP ; ce lien a été révoqué.',
            );
        })
        .catch(() => this.logger.warn('Un lien d’invitation non envoyé doit être révoqué.'));
      throw error;
    }
  }

  async changeStatus(
    actor: Principal,
    userId: string,
    { status }: ChangeStatusDto,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await this.serializeAdminChanges(tx);
      await this.authorize(tx, actor, userId, true);
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      if (user.status === status) return;
      if (status === 'SUSPENDED') await this.protectLastAdmin(tx, user);
      await tx.user.update({ where: { id: userId }, data: { status } });
      await this.sessions.revoke(tx, userId);
      const suspended = status === 'SUSPENDED';
      const message = suspended ? 'Compte suspendu.' : 'Compte réactivé.';
      await this.notify(tx, userId, message);
      await this.log(
        tx,
        actor.userId,
        userId,
        suspended ? 'SUSPEND' : 'REACTIVATE',
        message,
      );
    });
  }

  async changeRole(
    actor: Principal,
    userId: string,
    { currentRole, role }: ChangeRoleDto,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await this.serializeAdminChanges(tx);
      await this.authorize(tx, actor, userId, true);
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      if (user.role !== currentRole) throw new ConflictException();
      if (role === currentRole) return;
      if (role === 'USER') await this.protectLastAdmin(tx, user);
      await tx.user.update({ where: { id: userId }, data: { role } });
      // Le rôle est relu à chaque requête. Les sessions ouvertes avec l’ancien rôle doivent expirer au même commit.
      await this.sessions.revoke(tx, userId);
      await this.notify(tx, userId, 'Votre rôle a été modifié. Reconnectez-vous pour accéder à votre compte.');
      await this.log(
        tx,
        actor.userId,
        userId,
        'CHANGE_ROLE',
        `Rôle modifié (${currentRole} → ${role}).`,
      );
    });
  }

  async delete(actor: Principal, userId: string, admin = false) {
    const avatarPath = await this.prisma.$transaction(async (tx) => {
      await this.serializeAdminChanges(tx);
      await this.authorize(tx, actor, userId, admin);
      const user = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        include: { profile: { select: { avatarMediaId: true } } },
      });
      await this.protectLastAdmin(tx, user);
      await tx.activityLog.updateMany({
        where: { target: 'ACCOUNT', targetId: userId },
        data: { targetId: null },
      });
      if (admin)
        await this.log(tx, actor.userId, null, 'DELETE', 'Compte supprimé.');
      // L'abonnement newsletter rattaché est désabonné avant la suppression (retrait du segment Resend).
      await unsubscribeOnAccountDeletion(tx, userId);
      // Les FK préservent les discussions et effacent les identifiants ainsi que les sessions.
      await tx.user.delete({ where: { id: userId } });
      return removeAvatarRecord(tx, user.profile?.avatarMediaId);
    });
    await removeAvatarFile(this.config.avatarDirectory, avatarPath);
  }

  private async issue(
    tx: Prisma.TransactionClient,
    userId: string,
    purpose: AccountTokenPurpose,
    newEmail?: string,
  ) {
    const now = new Date();
    const token = opaqueToken();
    if (purpose === 'EMAIL_CHANGE') {
      await tx.accountToken.deleteMany({ where: { userId, purpose } });
    } else {
      await tx.accountToken.updateMany({
        where: { userId, purpose, revokedAt: null, consumedAt: null },
        data: { revokedAt: now },
      });
    }
    await tx.accountToken.create({
      data: {
        userId,
        purpose,
        tokenHash: tokenHash(token),
        newEmail,
        createdAt: now,
        expiresAt: new Date(now.getTime() + accountLinkMinutes[purpose] * 60_000),
      },
    });
    return token;
  }

  /** Contrôle sans verrou, seulement indicatif : consume() reste l'unique décision faisant foi. */
  private async assertTokenUsable(purpose: AccountTokenPurpose, token: string) {
    const current = await this.prisma.accountToken.findUnique({
      where: { tokenHash: tokenHash(token) },
      select: { purpose: true, consumedAt: true, revokedAt: true, expiresAt: true, user: { select: { status: true } } },
    });
    if (
      !current ||
      current.purpose !== purpose ||
      current.consumedAt ||
      current.revokedAt ||
      current.expiresAt <= new Date() ||
      current.user.status !== 'ACTIVE'
    )
      throw new BadRequestException();
  }

  private async consume<T>(
    purpose: AccountTokenPurpose,
    token: string,
    apply: (
      tx: Prisma.TransactionClient,
      record: Prisma.AccountTokenGetPayload<{ include: { user: true } }>,
    ) => Promise<T>,
  ) {
    const hash = tokenHash(token);
    const candidate = await this.prisma.accountToken.findUnique({
      where: { tokenHash: hash },
      select: { userId: true },
    });
    if (!candidate) throw new BadRequestException();
    return this.prisma.$transaction(
      async (tx) => {
        // Relecture sous verrou : deux requêtes portant le même jeton passent ici l'une après l'autre.
        await lockUser(tx, candidate.userId);
        const current = await tx.accountToken.findUnique({
          where: { tokenHash: hash },
          include: { user: true },
        });
        const now = new Date();
        if (
          !current ||
          current.purpose !== purpose ||
          current.consumedAt ||
          current.revokedAt ||
          current.expiresAt <= now ||
          current.user.status !== 'ACTIVE'
        )
          throw new BadRequestException();

        // Le jeton est consommé AVANT l'action, dans la même transaction : la seconde requête le trouve
        // consommé et échoue ; si l'action échoue, le rollback rend le jeton à nouveau utilisable.
        await tx.accountToken.update({
          where: { id: current.id },
          data: { consumedAt: now },
        });
        const result = await apply(tx, current);
        if (purpose === 'EMAIL_CHANGE')
          await tx.accountToken.delete({ where: { id: current.id } });
        return result;
      },
      { timeout: 10_000 },
    );
  }

  private async authorize(
    tx: Prisma.TransactionClient,
    principal: Principal,
    targetId: string,
    admin: boolean,
  ) {
    if (!admin && targetId !== principal.userId) throw new ForbiddenException();
    for (const id of [...new Set([principal.userId, targetId])].sort())
      await lockUser(tx, id);
    const actor = await this.sessions.assertLive(
      tx,
      principal.userId,
      principal.sessionId,
    );
    if (admin && actor.role !== 'ADMIN') throw new ForbiddenException();
  }

  private async serializeAdminChanges(tx: Prisma.TransactionClient) {
    // Deux administrateurs peuvent se rétrograder ou se suspendre mutuellement au même moment : chacun,
    // isolément, verrait encore l'autre comme administrateur actif. Ce verrou consultatif ordonne toutes les
    // opérations qui peuvent retirer un administrateur ; le trigger proteger_dernier_administrateur reste
    // le dernier rempart si un autre chemin écrivait dans users. Ordre : verrou consultatif, puis comptes.
    await lockAdvisory(tx, 'adminAccounts');
  }

  private async protectLastAdmin(
    tx: Prisma.TransactionClient,
    user: {
      id: string;
      role: string;
      status: string;
      passwordSetupPending: boolean;
    },
  ) {
    if (
      user.role !== 'ADMIN' ||
      user.status !== 'ACTIVE' ||
      user.passwordSetupPending
    )
      return;
    const replacement = await tx.user.findFirst({
      where: {
        ...operationalAdmin,
        id: { not: user.id },
      },
      select: { id: true },
    });
    if (!replacement) throw new ConflictException();
  }

  private notify(
    tx: Prisma.TransactionClient,
    userId: string,
    message: string,
  ) {
    return tx.notification.create({
      data: { userId, type: 'ACCOUNT', title: 'Compte', message },
    });
  }

  private log(
    tx: Prisma.TransactionClient,
    userId: string,
    targetId: string | null,
    action: Prisma.ActivityLogUncheckedCreateInput['action'],
    description: string,
  ) {
    return tx.activityLog.create({
      data: { userId, action, target: 'ACCOUNT', targetId, description },
    });
  }
}
