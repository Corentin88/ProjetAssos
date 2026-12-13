import { describe, expect, it } from 'vitest';
import { editorialDate, effectiveArticleDate } from './article-date.js';

describe('Date éditoriale parisienne', () => {
  const now = new Date('2026-12-06T00:00:00.000Z');

  it('choisit minuit à Paris, y compris au changement d’heure', () => {
    expect(editorialDate('2026-03-29', null, now)?.toISOString()).toBe('2026-03-28T23:00:00.000Z');
    expect(editorialDate('2026-10-25', null, now)?.toISOString()).toBe('2026-10-24T22:00:00.000Z');
    expect(editorialDate('2026-10-26', null, now)?.toISOString()).toBe('2026-10-25T23:00:00.000Z');
  });

  it('garde l’instant historique le même jour et distingue omission et retrait', () => {
    const historical = new Date('2013-04-04T16:29:15.432Z');
    const article = { createdAt: now };
    expect(editorialDate('2013-04-04', historical, now)).toBe(historical);
    expect(editorialDate(undefined, historical, now)).toBe(historical);
    expect(editorialDate(null, historical, now)).toBeNull();
    expect(effectiveArticleDate(article, { editorialDate: null })).toBe(now);
    expect(effectiveArticleDate(article, { editorialDate: historical })).toBe(historical);
  });

  it('refuse les jours impossibles et une nouvelle date future', () => {
    expect(() => editorialDate('2026-02-29', null, now)).toThrow('date de publication valide');
    expect(() => editorialDate('2026-12-07', null, now)).toThrow('ne peut pas être future');
  });
});
