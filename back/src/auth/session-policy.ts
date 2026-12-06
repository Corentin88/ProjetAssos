import type { UserRole } from '../../generated/prisma/client.js';

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

export const accessSeconds = 15 * 60;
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

export function absoluteSessionDeadline(session: {
  expiresAt: Date; createdAt: Date; persistent: boolean;
}, role: UserRole) {
  return Math.min(session.expiresAt.getTime(), session.createdAt.getTime() + sessionPolicy(role, session.persistent).maximum);
}

export function liveSession(session: {
  expiresAt: Date; createdAt: Date; lastActivityAt: Date | null; persistent: boolean;
}, role: UserRole, now: Date) {
  return session.lastActivityAt !== null
    && absoluteSessionDeadline(session, role) > now.getTime()
    && session.lastActivityAt.getTime() + sessionPolicy(role, session.persistent).inactivity > now.getTime();
}
