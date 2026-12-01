import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PublicContentCache, publicContentTtlMs } from './public-content-cache.js';

describe('Cache de l’instantané public', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['performance'] }));
  afterEach(() => vi.useRealTimers());

  it('partage un calcul entre requêtes simultanées puis expire', async () => {
    const cache = new PublicContentCache();
    const load = vi.fn(async () => ({ articles: load.mock.calls.length }));
    const [a, b] = await Promise.all([cache.get(load), cache.get(load)]);
    expect(a).toBe(b);
    expect(load).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(publicContentTtlMs - 1);
    await cache.get(load);
    expect(load).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2);
    expect(await cache.get(load)).toEqual({ articles: 2 });
  });

  it('ne sert pas après une écriture un calcul commencé avant elle', async () => {
    const cache = new PublicContentCache();
    let release!: (value: string) => void;
    const slow = cache.get(() => new Promise<string>(resolve => { release = resolve; }));
    cache.invalidate();
    const fresh = cache.get(async () => 'après');
    release('avant');
    expect(await slow).toBe('avant');
    expect(await fresh).toBe('après');
    expect(await cache.get(async () => 'jamais')).toBe('après');
  });

  it('ne conserve pas un échec de calcul', async () => {
    const cache = new PublicContentCache();
    await expect(cache.get(() => Promise.reject(new Error('base')))).rejects.toThrow('base');
    expect(await cache.get(async () => 'ok')).toBe('ok');
  });
});
