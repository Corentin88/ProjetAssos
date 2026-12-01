import type { INestApplication } from '@nestjs/common';
import { SessionService } from '../../src/auth/session.service.js';
import { PrismaService } from '../../src/prisma/prisma.module.js';

/** Ouvre une session réelle (lignes sessions et refresh_tokens) sans passer par la connexion HTTP. */
export async function createTestSession(app: INestApplication, userId: string) {
  const sessions = app.get(SessionService);
  const issued = await app.get(PrismaService).$transaction(tx => sessions.create(tx, userId));
  return {
    sessionId: issued.session.id,
    accessToken: (await sessions.access(userId, issued.session.id)).accessToken,
    refreshCookie: `projetassos_refresh=${issued.refreshToken}`,
  };
}
