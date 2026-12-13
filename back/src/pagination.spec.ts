import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { PageQuery, SearchPageQuery, containsText, pageWindow, searchTerms } from './pagination.js';

const errors = (query: Record<string, string>, type: typeof PageQuery = PageQuery) =>
  validateSync(plainToInstance(type, query)).map(error => error.property);

describe('Pagination des listes', () => {
  it('accepte uniquement une page entière et les tailles proposées, plafonnées à 100', () => {
    expect(errors({})).toEqual([]);
    expect(errors({ page: '3', limit: '50' })).toEqual([]);
    expect(plainToInstance(PageQuery, { page: '3', limit: '100' })).toMatchObject({ page: 3, limit: 100 });
    for (const page of ['0', '-1', '1.5', '01', 'abc', '1000001']) expect(errors({ page }), page).toEqual(['page']);
    for (const limit of ['0', '5', '15', '101', '1000', 'abc']) expect(errors({ limit }), limit).toEqual(['limit']);
    expect(errors({ q: 'x'.repeat(256) }, SearchPageQuery)).toEqual(['q']);
  });

  it('sert 20 éléments par défaut et ramène une page hors limites à la dernière page valide', () => {
    expect(pageWindow(154, {})).toEqual({ meta: { total: 154, page: 1, limit: 20, pages: 8 }, skip: 0, take: 20 });
    expect(pageWindow(154, { page: 8 })).toMatchObject({ meta: { page: 8 }, skip: 140 });
    expect(pageWindow(140, { page: 8 })).toMatchObject({ meta: { page: 7, pages: 7 }, skip: 120 });
    expect(pageWindow(21, { page: 2, limit: 10 })).toMatchObject({ meta: { page: 2, pages: 3 }, skip: 10, take: 10 });
    expect(pageWindow(0, { page: 5, limit: 50 })).toEqual({ meta: { total: 0, page: 1, limit: 50, pages: 0 }, skip: 0, take: 50 });
  });

  it('découpe la recherche en mots et en borne le nombre', () => {
    expect(searchTerms('  Jean   Dupont ')).toEqual(['Jean', 'Dupont']);
    expect(searchTerms(undefined)).toEqual([]);
    expect(searchTerms('   ')).toEqual([]);
    expect(searchTerms('a b c d e f g h i j')).toHaveLength(8);
  });

  it('cherche littéralement les jokers SQL saisis', () => {
    expect(containsText(String.raw`50%_a\b`)).toEqual({ contains: String.raw`50\%\_a\\b`, mode: 'insensitive' });
    expect(containsText('Émilie')).toEqual({ contains: 'Émilie', mode: 'insensitive' });
  });
});
