import type { Response } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PublicContentCache, publicContentEntries, publicContentTtlMs, sendPublic } from './public-content-cache.js';

describe('Cache du contenu public', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['performance'] }));
  afterEach(() => vi.useRealTimers());

  it('partage un calcul entre requêtes simultanées d’une même clé puis expire', async () => {
    const cache = new PublicContentCache();
    const load = vi.fn(async () => ({ articles: load.mock.calls.length }));
    const [a, b] = await Promise.all([cache.get('site', load), cache.get('site', load)]);
    expect(a).toBe(b);
    expect(JSON.parse(a.body)).toEqual({ articles: 1 });
    expect(load).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(publicContentTtlMs - 1);
    await cache.get('site', load);
    expect(load).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2);
    expect(JSON.parse((await cache.get('site', load)).body)).toEqual({ articles: 2 });
  });

  it('sépare les clés et calcule une empreinte stable, propre au contenu', async () => {
    const cache = new PublicContentCache();
    const first = await cache.get('articles:a', async () => ({ page: 1 }));
    const other = await cache.get('articles:b', async () => ({ page: 2 }));
    expect(first.etag).toMatch(/^W\/"[\w-]{32}"$/);
    expect(other.etag).not.toBe(first.etag);
    cache.invalidate();
    // Même contenu recalculé : même empreinte, le navigateur reçoit 304 sans corps.
    expect((await cache.get('articles:a', async () => ({ page: 1 }))).etag).toBe(first.etag);
  });

  it('ne sert pas après une écriture un calcul commencé avant elle, pour aucune clé', async () => {
    const cache = new PublicContentCache();
    let release!: (value: string) => void;
    const slow = cache.get('home', () => new Promise<string>(resolve => { release = resolve; }));
    await cache.get('site', async () => 'site avant');
    cache.invalidate();
    const fresh = cache.get('home', async () => 'après');
    release('avant');
    expect((await slow).body).toBe('"avant"');
    expect((await fresh).body).toBe('"après"');
    expect((await cache.get('home', async () => 'jamais')).body).toBe('"après"');
    expect((await cache.get('site', async () => 'site après')).body).toBe('"site après"');
  });

  it('ne conserve pas un échec de calcul (article introuvable, base indisponible)', async () => {
    const cache = new PublicContentCache();
    await expect(cache.get('article:x', () => Promise.reject(new Error('base')))).rejects.toThrow('base');
    expect((await cache.get('article:x', async () => 'ok')).body).toBe('"ok"');
  });

  it('borne le nombre de réponses conservées en écartant les plus anciennes', async () => {
    const cache = new PublicContentCache();
    for (let index = 0; index <= publicContentEntries; index++) await cache.get(`q:${index}`, async () => index);
    const oldest = vi.fn(async () => 'recalculé');
    expect((await cache.get('q:0', oldest)).body).toBe('"recalculé"');
    expect(oldest).toHaveBeenCalledTimes(1);
    const recent = vi.fn(async () => 'inutile');
    await cache.get(`q:${publicContentEntries}`, recent);
    expect(recent).not.toHaveBeenCalled();
  });

  it('envoie une réponse publique revalidable, jamais stockée sans revalidation', () => {
    const set = vi.fn();
    const body = sendPublic({ set } as unknown as Response, { body: '{"a":1}', etag: 'W/"x"' });
    expect(body).toBe('{"a":1}');
    expect(set).toHaveBeenCalledWith({ 'Cache-Control': 'no-cache', ETag: 'W/"x"', 'Content-Type': 'application/json; charset=utf-8' });
  });
});
