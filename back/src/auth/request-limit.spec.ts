import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpRequestLimit, RequestLimit } from './request-limit.js';

describe('Quota en mémoire', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }));
  afterEach(() => vi.useRealTimers());

  it('purge chaque adresse à son échéance en l’absence de requêtes', () => {
    const limit = new RequestLimit(1, 2);
    expect(limit.retryAfter('192.0.2.1')).toBe(0);
    vi.advanceTimersByTime(10_000);
    expect(limit.retryAfter('192.0.2.2')).toBe(0);
    expect(limit.retryAfter('192.0.2.3')).toBe(60);
    expect(limit.retryAfter('192.0.2.1')).toBe(50);
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(50_000);
    expect([...limit['windows'].keys()]).toEqual(['192.0.2.2']);
    vi.advanceTimersByTime(10_000);
    expect(limit['windows'].size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(limit.retryAfter('192.0.2.1')).toBe(0);
  });

  it('annule le nettoyage et libère les clés à la fermeture de Nest', () => {
    const limit = new HttpRequestLimit();
    limit.retryAfter('192.0.2.1');
    expect(vi.getTimerCount()).toBe(1);
    limit.onModuleDestroy();
    expect(limit['windows'].size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
