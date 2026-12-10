import type { UserRole } from '../../generated/prisma/client.js';

/**
 * Politique de durée des sessions.
 *
 * Deux jetons coexistent : un jeton d'accès JWT court (`accessSeconds`), gardé en mémoire par le front,
 * et un jeton de renouvellement opaque, dans un cookie HttpOnly, qui porte la session en base.
 * Une session expire à la première de ces deux échéances :
 * - `maximum` : durée absolue depuis la connexion, que l'utilisateur soit actif ou non ;
 * - `inactivity` : délai sans activité réelle (voir SessionService.recordActivity).
 *
 * « Rester connecté » (`persistent`) allonge ces durées pour les membres. Pour un administrateur, elles
 * restent courtes dans les deux cas, car une session oubliée ouverte donne accès à toute l'administration :
 * la persistance ne fait que survivre à la fermeture du navigateur, dans la limite d'une journée.
 */
const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

export const accessSeconds = 15 * 60;
/** Au plus une écriture de `lastActivityAt` par minute et par session, pour ne pas écrire à chaque requête. */
export const activityInterval = minute;

const sessionPolicies = {
  USER: {
    classic: { maximum: day, inactivity: 2 * hour },
    persistent: { maximum: 30 * day, inactivity: 7 * day },
  },
  ADMIN: {
    classic: { maximum: 8 * hour, inactivity: hour },
    persistent: { maximum: day, inactivity: hour },
  },
};

export function sessionPolicy(role: UserRole, persistent: boolean) {
  return sessionPolicies[role][persistent ? 'persistent' : 'classic'];
}

/** Échéance absolue : la plus proche entre l'expiration enregistrée et le plafond du rôle actuel. */
export function absoluteSessionDeadline(session: {
  expiresAt: Date; createdAt: Date; persistent: boolean;
}, role: UserRole) {
  return Math.min(session.expiresAt.getTime(), session.createdAt.getTime() + sessionPolicy(role, session.persistent).maximum);
}

/**
 * Le rôle est celui lu au moment du contrôle, pas celui de la connexion : un membre promu administrateur
 * passe immédiatement sous les durées administrateur, ce qui peut clore une session déjà longue.
 */
export function liveSession(session: {
  expiresAt: Date; createdAt: Date; lastActivityAt: Date | null; persistent: boolean;
}, role: UserRole, now: Date) {
  return session.lastActivityAt !== null
    && absoluteSessionDeadline(session, role) > now.getTime()
    && session.lastActivityAt.getTime() + sessionPolicy(role, session.persistent).inactivity > now.getTime();
}
