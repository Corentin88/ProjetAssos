import { Prisma } from '../../generated/prisma/client.js';
import { ContentInputError } from './content-input.error.js';

const parisDate = new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
const parisOffset = new Intl.DateTimeFormat('en', { timeZone: 'Europe/Paris', timeZoneName: 'longOffset' });

export function editorialDate(input: string | null | undefined, previous: Date | null, now = new Date()) {
  if (input === undefined) return previous;
  if (input === null) return null;
  const midnight = new Date(input + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input) || input.startsWith('0000') ||
    Number.isNaN(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== input)
    throw new ContentInputError('Choisissez une date de publication valide.');
  if (previous && parisDate.format(previous) === input) return previous;
  if (input > parisDate.format(now))
    throw new ContentInputError('La date éditoriale ne peut pas être future. Pour une mise en ligne ultérieure, utilisez la programmation.');

  // L’offset de Paris est stable autour de minuit, y compris les jours de changement d’heure.
  const zone = parisOffset.formatToParts(midnight).find(part => part.type === 'timeZoneName')?.value;
  return new Date(input + 'T00:00:00' + (zone?.slice(3) || 'Z'));
}

export function effectiveArticleDate(article: { createdAt: Date }, version?: { editorialDate: Date | null }) {
  return version?.editorialDate ?? article.createdAt;
}

// Les requêtes éditoriales utilisent les alias a pour l’article et v pour sa version.
export const effectiveArticleDateSql = Prisma.sql`COALESCE(v.editorial_date, a.created_at)`;
