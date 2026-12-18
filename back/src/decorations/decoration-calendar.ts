/**
 * Calendrier des décorations événementielles : fonctions pures, sans base ni horloge implicite.
 *
 * Les dates sont des dates civiles « AAAA-MM-JJ » du fuseau Europe/Paris. Elles sont manipulées
 * comme des numéros de jour (jours depuis le 1er janvier 1970), ce qui rend les changements
 * d'heure sans effet : une période du 24 au 26 décembre couvre exactement les jours 24, 25 et 26.
 */

export const decorationThemeIds = [
  'NOEL', 'SAINT_NICOLAS', 'NOUVEL_AN', 'GALETTE_DES_ROIS', 'SAINT_VALENTIN', 'CHANDELEUR', 'PAQUES', 'HALLOWEEN',
  'FETE_NATIONALE', 'COMMEMORATION', 'TARTELETTES', 'PRINTEMPS', 'ETE', 'AUTOMNE', 'HIVER',
] as const;
export type DecorationThemeId = (typeof decorationThemeIds)[number];

export const decorationPlacementIds = ['NAVBAR', 'BANNER', 'CORNERS', 'BACKGROUND', 'FOOTER', 'LOGO'] as const;
export type DecorationPlacementId = (typeof decorationPlacementIds)[number];

export const decorationModes = ['IMMEDIATE', 'SCHEDULED'] as const;
export type DecorationMode = (typeof decorationModes)[number];
export type DecorationPeriod = { startDate: string; endDate: string | null };

const all = decorationPlacementIds;
const withoutLogo = all.filter(placement => placement !== 'LOGO');

/**
 * Emplacements réellement dessinés par chaque thème (miroir de front/src/decorations/themes.ts) et
 * présence d'animations. Commémorations n'a aucune animation : le thème reste sobre. Ce catalogue
 * ne fixe aucune date : la période proposée pour un thème n'est qu'un préremplissage du formulaire.
 */
export const decorationThemes: Record<DecorationThemeId, { name: string; placements: readonly DecorationPlacementId[]; animated: boolean }> = {
  NOEL: { name: 'Noël', placements: all, animated: true },
  SAINT_NICOLAS: { name: 'Saint-Nicolas', placements: all, animated: true },
  NOUVEL_AN: { name: 'Nouvel An', placements: withoutLogo, animated: true },
  GALETTE_DES_ROIS: { name: 'Galette des rois', placements: all, animated: true },
  SAINT_VALENTIN: { name: 'Saint-Valentin', placements: withoutLogo, animated: true },
  CHANDELEUR: { name: 'Chandeleur', placements: withoutLogo, animated: true },
  PAQUES: { name: 'Pâques', placements: withoutLogo, animated: true },
  HALLOWEEN: { name: 'Halloween', placements: all, animated: true },
  FETE_NATIONALE: { name: 'Fête nationale', placements: all, animated: true },
  COMMEMORATION: { name: 'Commémorations', placements: ['NAVBAR', 'BANNER', 'CORNERS', 'FOOTER', 'LOGO'], animated: false },
  TARTELETTES: { name: 'Fête des tartelettes', placements: withoutLogo, animated: true },
  PRINTEMPS: { name: 'Passage au printemps', placements: withoutLogo, animated: true },
  ETE: { name: 'Passage à l’été', placements: withoutLogo, animated: true },
  AUTOMNE: { name: 'Passage à l’automne', placements: withoutLogo, animated: true },
  HIVER: { name: 'Passage à l’hiver', placements: withoutLogo, animated: true },
};

const DAY_MS = 86_400_000;
const parisDateFormat = new Intl.DateTimeFormat('fr-CA', {
  timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit',
});
const parisOffsetFormat = new Intl.DateTimeFormat('en', { timeZone: 'Europe/Paris', timeZoneName: 'longOffset' });

/** Vrai pour une date civile existante au format AAAA-MM-JJ (le 29 février n'existe que les années bissextiles). */
export function isCivilDate(value: unknown): value is string {
  if (typeof value !== 'string' || value.startsWith('0000-') || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function dayNumber(date: string): number {
  return Date.parse(date + 'T00:00:00Z') / DAY_MS;
}

/** Date civile du jour à Paris, indépendante du fuseau du serveur. */
export function parisToday(now: Date): string {
  return parisDateFormat.format(now);
}

/** Instant du début (minuit, heure de Paris) d'une date civile, y compris les jours de changement d'heure. */
export function parisMidnight(day: number): Date {
  const midnight = new Date(day * DAY_MS);
  // À Paris, les transitions modernes ont lieu après minuit local, hors de la plage de décalage.
  const zone = parisOffsetFormat.formatToParts(midnight).find(part => part.type === 'timeZoneName')?.value;
  const [hours = 0, minutes = 0, seconds = 0] = (zone?.slice(4) ?? '').split(':').map(Number);
  const offset = (hours * 3600 + minutes * 60 + seconds) * (zone?.[3] === '-' ? -1 : 1);
  return new Date(midnight.getTime() - offset * 1000);
}

/** Les bornes sont inclusives. Une date de fin absente ouvre la période indéfiniment. */
export function activeRule<T extends DecorationPeriod>(periods: readonly T[], today: string): T | null {
  const active = periods.filter(period => period.startDate <= today && (!period.endDate || today <= period.endDate));
  return active.length === 1 ? active[0] : null;
}

export function nextChangeDay(periods: readonly DecorationPeriod[], today: string): number | null {
  const active = activeRule(periods, today);
  if (active) return active.endDate ? dayNumber(active.endDate) + 1 : null;
  const next = periods.reduce<string | null>((earliest, period) =>
    period.startDate > today && (!earliest || period.startDate < earliest) ? period.startDate : earliest, null);
  return next ? dayNumber(next) : null;
}

/** Un conflit doit encore pouvoir affecter l'affichage à partir d'aujourd’hui. */
export function findOverlap<T extends DecorationPeriod>(candidate: DecorationPeriod, others: readonly T[], today: string) {
  return others.find(other =>
    (!candidate.endDate || (candidate.endDate >= today && candidate.endDate >= other.startDate))
    && (!other.endDate || (other.endDate >= today && other.endDate >= candidate.startDate)),
  );
}
