import type { NewsletterSendMode, Prisma } from '../../generated/prisma/client.js';

/** Fuseau des échéances du récapitulatif, indépendant du fuseau du serveur. */
export const digestTimeZone = 'Europe/Paris';

export type DigestSchedule = { weekday: number; sendMinute: number };
export type LockedSettings = DigestSchedule & { mode: NewsletterSendMode; lastDigestAt: Date };

/** Bail d'une campagne en cours de traitement : au-delà, un traitement interrompu est repris. */
export const campaignLeaseMinutes = 10;

const dayMs = 86_400_000;
const parisDate = new Intl.DateTimeFormat('fr-CA', { timeZone: digestTimeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
const parisOffset = new Intl.DateTimeFormat('en', { timeZone: digestTimeZone, timeZoneName: 'longOffset' });

/** Décalage de Paris par rapport à UTC, en minutes, à un instant donné (60 l'hiver, 120 l'été). */
function offsetMinutes(instant: number) {
  const zone = parisOffset.formatToParts(instant).find((part) => part.type === 'timeZoneName')?.value ?? 'GMT';
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(zone);
  return match ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) : 0;
}

/**
 * Instant d'une heure locale de Paris (date civile + minutes depuis minuit), changements d'heure compris :
 * - heure inexistante (passage à l'heure d'été, ex. 2 h 30) : décalée d'une heure plus tard (3 h 30) ;
 * - heure ambiguë (retour à l'heure d'hiver, ex. 2 h 30) : seconde occurrence, en heure d'hiver.
 */
export function parisInstant(civilDate: string, minute: number) {
  const [year, month, day] = civilDate.split('-').map(Number);
  const wall = Date.UTC(year, month - 1, day, 0, minute);
  const guess = wall - offsetMinutes(wall) * 60_000;
  const offset = offsetMinutes(guess);
  return new Date(offset === offsetMinutes(wall) ? guess : wall - offset * 60_000);
}

const shiftDate = (civilDate: string, days: number) => new Date(Date.parse(`${civilDate}T00:00:00Z`) + days * dayMs).toISOString().slice(0, 10);
/** Jour ISO 8601 d'une date civile : 1 = lundi … 7 = dimanche. */
const isoWeekday = (civilDate: string) => new Date(`${civilDate}T00:00:00Z`).getUTCDay() || 7;

/** Dernière échéance atteinte (antérieure ou égale à `now`). */
export function latestDigestSlot(now: Date, schedule: DigestSchedule) {
  const today = parisDate.format(now);
  const day = shiftDate(today, -((isoWeekday(today) - schedule.weekday + 7) % 7));
  const slot = parisInstant(day, schedule.sendMinute);
  // Le calcul repart de la date civile : une semaine de changement d'heure ne fait pas 168 heures.
  return slot <= now ? slot : parisInstant(shiftDate(day, -7), schedule.sendMinute);
}

/** Prochaine échéance strictement postérieure à `now`. */
export function nextDigestSlot(now: Date, schedule: DigestSchedule) {
  const latest = latestDigestSlot(now, schedule);
  return parisInstant(shiftDate(parisDate.format(latest), 7), schedule.sendMinute);
}

/** Échéance précédant une échéance donnée : début normal de la période couverte. */
const previousDigestSlot = (slot: Date, schedule: DigestSchedule) =>
  parisInstant(shiftDate(parisDate.format(slot), -7), schedule.sendMinute);

export const formatSendTime = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
export const parseSendTime = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/**
 * Ligne unique des réglages, verrouillée jusqu'à la fin de la transaction : le worker et les
 * administrateurs traitent les échéances l'un après l'autre. Recréée avec les valeurs par défaut si
 * elle manque (sa date d'échéance vaut alors l'instant présent : aucun envoi rétroactif).
 */
export async function lockNewsletterSettings(tx: Prisma.TransactionClient): Promise<LockedSettings> {
  await tx.$executeRaw`INSERT INTO newsletter_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING`;
  const [row] = await tx.$queryRaw<LockedSettings[]>`
    SELECT mode, weekday, send_minute AS "sendMinute", last_digest_at AS "lastDigestAt"
    FROM newsletter_settings WHERE id = 1 FOR UPDATE`;
  return row;
}

/**
 * Regroupe dans un récapitulatif les annonces en attente publiées avant `cutoff` (frontière exclue :
 * un article publié à l'instant même de l'échéance part la semaine suivante).
 * Seules les annonces jamais engagées auprès de Resend sont prises : sans Broadcast et non réservées
 * par un passage du worker en cours. Chaque annonce n'est rattachée qu'une fois (statut GROUPED).
 * Renvoie l'identifiant du récapitulatif, ou null s'il n'y a rien à envoyer (aucun courriel vide).
 */
export async function collectDigest(tx: Prisma.TransactionClient, cutoff: Date, periodStart: Date, label: string) {
  const rows = await tx.$queryRaw<{ id: string; createdAt: Date }[]>`
    SELECT id, created_at AS "createdAt" FROM newsletter_campaigns
    WHERE kind = 'ARTICLE' AND status = 'PENDING' AND digest_id IS NULL AND broadcast_id IS NULL
      AND created_at < ${cutoff}
      AND (locked_at IS NULL OR locked_at < statement_timestamp() - make_interval(mins => ${campaignLeaseMinutes}))
    ORDER BY created_at, id
    FOR UPDATE`;
  if (!rows.length) return null;
  // Une annonce reportée (échéance manquée, changement de réglage) élargit la période affichée.
  const start = new Date(Math.min(periodStart.getTime(), rows[0].createdAt.getTime()));
  const count = rows.length;
  const digest = await tx.newsletterCampaign.create({
    data: {
      kind: 'DIGEST',
      articleTitle: `${label} : ${count} article${count > 1 ? 's' : ''}`,
      periodStart: start,
      periodEnd: cutoff,
    },
    select: { id: true },
  });
  await tx.newsletterCampaign.updateMany({
    where: { id: { in: rows.map((row) => row.id) } },
    data: { status: 'GROUPED', digestId: digest.id, lockedAt: null },
  });
  return digest.id;
}

/**
 * Traite l'échéance due selon les réglages verrouillés : au plus un récapitulatif, jamais une série.
 * Une échéance manquée depuis plus de `maxAgeMs` (serveur arrêté) n'est pas rattrapée : elle est
 * marquée traitée et ses annonces, conservées, partent à l'échéance suivante.
 */
export async function processDueDigest(tx: Prisma.TransactionClient, settings: LockedSettings, now: Date, maxAgeMs: number) {
  if (settings.mode !== 'WEEKLY') return null;
  const slot = latestDigestSlot(now, settings);
  if (slot <= settings.lastDigestAt) return null;
  const digestId = now.getTime() - slot.getTime() <= maxAgeMs
    ? await collectDigest(tx, slot, previousDigestSlot(slot, settings), 'Récapitulatif hebdomadaire')
    : null;
  await tx.newsletterSettings.update({ where: { id: 1 }, data: { lastDigestAt: slot } });
  return digestId;
}

/** Prochain récapitulatif affiché : l'échéance atteinte mais pas encore traitée, sinon la suivante. */
export function upcomingDigest(settings: LockedSettings, now: Date, maxAgeMs: number) {
  if (settings.mode !== 'WEEKLY') return null;
  const latest = latestDigestSlot(now, settings);
  return latest > settings.lastDigestAt && now.getTime() - latest.getTime() <= maxAgeMs ? latest : nextDigestSlot(now, settings);
}
