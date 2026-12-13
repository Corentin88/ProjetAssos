import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { lockUser, SessionService } from './session.service.js';
import type { Principal } from './session.service.js';

/**
 * Autorisation d'une écriture d'administration, à appeler en tête de transaction.
 *
 * Le RoleGuard a déjà vérifié le rôle à l'entrée de la requête, mais cette vérification peut être
 * dépassée le temps que la transaction démarre : l'administrateur a pu être rétrogradé, suspendu ou
 * déconnecté entre-temps. On verrouille donc d'abord sa ligne `users` (même point de sérialisation que
 * les changements de rôle et de statut, voir lockUser), puis on relit sa session et son rôle sous ce
 * verrou. Une rétrogradation concurrente est ainsi soit validée avant (l'action est refusée), soit
 * appliquée après la fin de l'action.
 *
 * Ordre des verrous : ce verrou d'acteur d'abord, puis les verrous consultatifs et les lignes métier
 * (voir prisma/advisory-locks.ts), afin d'éviter les interblocages.
 */
export async function lockAdmin(
  tx: Prisma.TransactionClient,
  sessions: SessionService,
  actor: Principal,
) {
  await lockUser(tx, actor.userId);
  if (
    (await sessions.assertLive(tx, actor.userId, actor.sessionId)).role !==
    'ADMIN'
  ) {
    throw new ForbiddenException();
  }
}
