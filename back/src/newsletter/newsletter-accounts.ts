import { BadRequestException } from '@nestjs/common';
import type { NewsletterStatus, Prisma } from '../../generated/prisma/client.js';
import { opaqueToken, tokenHash } from '../auth/session.service.js';

/** Durée de validité d'un lien de confirmation d'abonnement. */
export const newsletterConfirmHours = 48;
/** Délai minimal entre deux e-mails de confirmation vers une même adresse (anti-harcèlement). */
export const newsletterResendCooldownMs = 5 * 60_000;

type LockedSubscription = {
  id: string;
  email: string;
  status: NewsletterStatus;
  userId: string | null;
  requestUserId: string | null;
  confirmTokenHash: string | null;
  confirmExpiresAt: Date | null;
  requestedAt: Date;
};

/**
 * Changement d'état d'un abonnement : la version de synchronisation est incrémentée pour que le
 * worker pousse le nouvel état vers Resend (comparaison sur la version, voir newsletter.worker.ts).
 */
export function statusChange(status: NewsletterStatus, now = new Date()) {
  return {
    status,
    syncStatus: 'PENDING' as const,
    syncVersion: { increment: 1 },
    syncAttempts: 0,
    syncNextAt: now,
    syncError: null,
  };
}

const activation = (now: Date) => ({
  ...statusChange('ACTIVE', now),
  confirmedAt: now,
  unsubscribedAt: null,
});

export const unsubscription = (now = new Date()) => ({
  ...statusChange('UNSUBSCRIBED', now),
  unsubscribedAt: now,
  confirmTokenHash: null,
  confirmExpiresAt: null,
  requestUserId: null,
});

/**
 * Ligne unique par adresse normalisée, créée si besoin puis verrouillée jusqu'à la fin de la transaction.
 * L'insertion « ON CONFLICT DO NOTHING » évite tout doublon entre requêtes concurrentes.
 */
async function lockByEmail(tx: Prisma.TransactionClient, email: string) {
  await tx.$executeRaw`INSERT INTO newsletter_subscriptions (email) VALUES (${email}) ON CONFLICT (email) DO NOTHING`;
  const [row] = await tx.$queryRaw<LockedSubscription[]>`
    SELECT id, email, status, user_id AS "userId", request_user_id AS "requestUserId",
      confirm_token_hash AS "confirmTokenHash", confirm_expires_at AS "confirmExpiresAt", requested_at AS "requestedAt"
    FROM newsletter_subscriptions WHERE email = ${email} FOR UPDATE`;
  return row;
}

/**
 * Prépare un e-mail de confirmation (double opt-in) et renvoie le jeton à envoyer après le COMMIT,
 * ou null quand aucun envoi n'est utile. La réponse publique reste identique dans tous les cas :
 * elle ne révèle jamais si l'adresse est déjà abonnée.
 * - Adresse déjà active : rien n'est envoyé, sauf pour rattacher un compte qui ne l'est pas encore.
 * - Demande récente encore valide : pas de nouvel envoi avant le délai anti-harcèlement.
 * - Le compte demandeur n'est rattaché qu'à la confirmation, et seulement si son adresse est identique.
 */
export async function prepareConfirmation(
  tx: Prisma.TransactionClient,
  email: string,
  requestUserId: string | null,
  now = new Date(),
) {
  const row = await lockByEmail(tx, email);
  if (row.status === 'ACTIVE' && (!requestUserId || row.userId === requestUserId)) return null;
  const requester = requestUserId ?? row.requestUserId;
  const recent =
    row.confirmTokenHash &&
    row.confirmExpiresAt! > now &&
    now.getTime() - row.requestedAt.getTime() < newsletterResendCooldownMs &&
    row.requestUserId === requester;
  if (recent) return null;
  const token = opaqueToken();
  await tx.newsletterSubscription.update({
    where: { id: row.id },
    data: {
      confirmTokenHash: tokenHash(token),
      confirmExpiresAt: new Date(now.getTime() + newsletterConfirmHours * 3_600_000),
      requestedAt: now,
      requestUserId: requester,
    },
  });
  return token;
}

/**
 * Confirmation par lien (preuve de contrôle de l'adresse) : jeton à usage unique et expirant.
 * Un abonné désabonné ne redevient actif que par cette démarche volontaire.
 */
export async function confirmSubscription(tx: Prisma.TransactionClient, token: string, now = new Date()) {
  const [row] = await tx.$queryRaw<LockedSubscription[]>`
    SELECT id, email, status, user_id AS "userId", request_user_id AS "requestUserId",
      confirm_token_hash AS "confirmTokenHash", confirm_expires_at AS "confirmExpiresAt", requested_at AS "requestedAt"
    FROM newsletter_subscriptions WHERE confirm_token_hash = ${tokenHash(token)} FOR UPDATE`;
  if (!row || !row.confirmExpiresAt || row.confirmExpiresAt <= now) throw new BadRequestException();
  let userId = row.userId;
  if (row.requestUserId) {
    const requester = await tx.user.findUnique({ where: { id: row.requestUserId }, select: { email: true } });
    if (requester?.email === row.email) {
      // Un compte n'a qu'un abonnement : l'éventuel abonnement d'une ancienne adresse est détaché.
      await tx.newsletterSubscription.updateMany({
        where: { userId: row.requestUserId, NOT: { id: row.id } },
        data: { userId: null },
      });
      userId = row.requestUserId;
    }
  }
  await tx.newsletterSubscription.update({
    where: { id: row.id },
    data: {
      ...(row.status === 'ACTIVE' ? {} : activation(now)),
      userId,
      confirmTokenHash: null,
      confirmExpiresAt: null,
      requestUserId: null,
    },
  });
}

/**
 * Création d'un compte Google avec la case newsletter cochée. Google certifie l'adresse
 * (email_verified) : l'abonnement devient actif sans second e-mail et est rattaché au compte.
 */
export async function subscribeVerifiedSignup(tx: Prisma.TransactionClient, userId: string, email: string) {
  const row = await lockByEmail(tx, email);
  await tx.newsletterSubscription.update({
    where: { id: row.id },
    data: {
      ...(row.status === 'ACTIVE' ? {} : activation(new Date())),
      userId,
      confirmTokenHash: null,
      confirmExpiresAt: null,
      requestUserId: null,
    },
  });
}

/**
 * Changement d'adresse du compte : l'abonnement reste attaché à l'ancienne adresse (jamais transféré)
 * et n'est plus géré depuis le compte. Une demande en attente du compte n'est plus rattachable.
 */
export async function detachOnEmailChange(tx: Prisma.TransactionClient, userId: string) {
  await tx.newsletterSubscription.updateMany({ where: { userId }, data: { userId: null } });
  await tx.newsletterSubscription.updateMany({ where: { requestUserId: userId }, data: { requestUserId: null } });
}

/**
 * Suppression du compte : l'abonnement rattaché est désabonné (choix soumis à validation) et les
 * demandes en attente du compte sont annulées. Les lignes sont ensuite purgées par la rétention.
 */
export async function unsubscribeOnAccountDeletion(tx: Prisma.TransactionClient, userId: string) {
  await tx.newsletterSubscription.updateMany({
    where: { requestUserId: userId },
    data: { requestUserId: null, confirmTokenHash: null, confirmExpiresAt: null },
  });
  const linked = await tx.newsletterSubscription.findUnique({ where: { userId }, select: { id: true, status: true } });
  if (!linked) return;
  await tx.newsletterSubscription.update({
    where: { id: linked.id },
    data: { ...(linked.status === 'UNSUBSCRIBED' ? {} : unsubscription()), userId: null },
  });
}

/** Première publication d'un article : une seule campagne par article (contrainte unique). */
export async function queueNewsletterAnnouncement(tx: Prisma.TransactionClient, articleId: string, title: string) {
  await tx.newsletterCampaign.createMany({
    data: [{ articleId, articleTitle: title.slice(0, 255) }],
    skipDuplicates: true,
  });
}
