import { ContentInputError } from '../content/content-input.error.js';
import { describe, expect, it } from 'vitest';
import { activeRule, dayNumber, decorationPlacementIds, decorationThemes, findOverlap, isCivilDate, nextChangeDay, parisMidnight, parisToday } from './decoration-calendar.js';
import { decorationData, decorationMessage } from './decoration-input.js';
import type { DecorationInput } from './decoration-input.js';

const period = (startDate: string, endDate: string | null) => ({ startDate, endDate });
const input = (values: Partial<DecorationInput> = {}): DecorationInput => ({
  theme: 'NOEL', mode: 'SCHEDULED', startDate: '2026-12-24', endDate: '2026-12-26',
  message: '', placements: ['NAVBAR'], animations: true, ...values,
});

describe('calendrier des décorations', () => {
  it('lit la date civile de Paris et le minuit local malgré les changements d’heure', () => {
    expect(parisToday(new Date('2026-12-23T23:30:00Z'))).toBe('2026-12-24');
    expect(parisToday(new Date('2026-07-13T22:30:00Z'))).toBe('2026-07-14');
    expect(parisMidnight(dayNumber('2026-03-29')).toISOString()).toBe('2026-03-28T23:00:00.000Z');
    expect(parisMidnight(dayNumber('2026-03-30')).toISOString()).toBe('2026-03-29T22:00:00.000Z');
    expect(parisMidnight(dayNumber('2026-10-25')).toISOString()).toBe('2026-10-24T22:00:00.000Z');
    expect(parisMidnight(dayNumber('2026-10-26')).toISOString()).toBe('2026-10-25T23:00:00.000Z');
  });

  it('inclut les deux bornes et franchit le changement d’année', () => {
    const ranges = [period('2026-12-31', '2027-01-02')];
    expect(activeRule(ranges, '2026-12-30')).toBeNull();
    expect(nextChangeDay(ranges, '2026-12-30')).toBe(dayNumber('2026-12-31'));
    for (const date of ['2026-12-31', '2027-01-01', '2027-01-02']) {
      expect(activeRule(ranges, date)).toBe(ranges[0]);
      expect(nextChangeDay(ranges, date)).toBe(dayNumber('2027-01-03'));
    }
    expect(activeRule(ranges, '2027-01-03')).toBeNull();
    expect(nextChangeDay(ranges, '2027-01-03')).toBeNull();
  });

  it('gère une journée et une période ouverte', () => {
    const single = period('2026-12-24', '2026-12-24');
    const manual = period('2026-12-25', null);
    expect(activeRule([single, manual], '2026-12-24')).toBe(single);
    expect(activeRule([single, manual], '2029-12-24')).toBe(manual);
    expect(nextChangeDay([single, manual], '2029-12-24')).toBeNull();
  });

  it('compare les périodes réelles, y compris les bornes et les fins ouvertes', () => {
    const today = '2026-12-06';
    const manual = period(today, null);
    const future = period('2027-12-24', '2027-12-26');
    expect(findOverlap(manual, [future], today)).toBe(future);
    expect(findOverlap(future, [manual], today)).toBe(manual);
    expect(findOverlap(period('2027-12-26', '2027-12-26'), [future], today)).toBe(future);
    expect(findOverlap(period('2027-12-27', '2027-12-28'), [future], today)).toBeUndefined();
    expect(findOverlap(manual, [period('2026-12-05', '2026-12-05')], today)).toBeUndefined();
  });

  it('valide les dates civiles', () => {
    expect(isCivilDate('2028-02-29')).toBe(true);
    expect(isCivilDate('2027-02-29')).toBe(false);
    expect(isCivilDate('0000-01-01')).toBe(false);
  });
});

describe('validation des programmations', () => {
  const today = '2026-12-01';
  it('programme les dates saisies pour tous les thèmes et sans limite de durée', () => {
    for (const [theme, info] of Object.entries(decorationThemes)) {
      expect(decorationData(input({ theme: theme as DecorationInput['theme'], placements: [info.placements[0]],
        animations: info.animated, startDate: '2037-01-01', endDate: '2057-12-31' }), today))
        .toMatchObject({ startDate: '2037-01-01', endDate: '2057-12-31' });
    }
  });

  it('active une décoration sans date de fin, à la date de Paris', () => {
    expect(decorationData(input({ mode: 'IMMEDIATE', startDate: undefined, endDate: undefined }), today))
      .toMatchObject({ startDate: today, endDate: null });
    expect(decorationData(input({ message: '  Joyeux   Noël ! ', placements: ['NAVBAR', 'NAVBAR', 'LOGO'] }), today))
      .toMatchObject({ message: 'Joyeux Noël !', placements: ['NAVBAR', 'LOGO'] });
  });

  it('refuse les dates incohérentes et les options indisponibles', () => {
    for (const data of [{ startDate: '2026-02-30' }, { endDate: '2026-12-23' },
      { startDate: '2026-11-01', endDate: '2026-11-30' }, { placements: [] },
      { theme: 'COMMEMORATION', placements: ['BANNER'], animations: true }] as Partial<DecorationInput>[]) {
      expect(() => decorationData(input(data), today)).toThrow(ContentInputError);
    }
  });

  it('n’accepte que du texte simple et borné', () => {
    expect(() => decorationMessage('<b>Noël</b>')).toThrow(ContentInputError);
    expect(() => decorationMessage('Noël\u0007')).toThrow(/texte simple/);
    expect(() => decorationMessage('Noël‮')).toThrow(/texte simple/);
    expect(() => decorationMessage('x'.repeat(121))).toThrow(/120/);
    expect(decorationMessage('é'.repeat(120))).toHaveLength(120);
    expect(decorationMessage('')).toBe('');
  });

  it('décrit les 15 thèmes et réserve Commémorations sans animation', () => {
    expect(Object.keys(decorationThemes)).toHaveLength(15);
    expect(decorationThemes.GALETTE_DES_ROIS).toMatchObject({ name: 'Galette des rois', placements: decorationPlacementIds });
    expect(Object.entries(decorationThemes).filter(([, theme]) => !theme.animated).map(([id]) => id)).toEqual(['COMMEMORATION']);
  });
});
