import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpRequestLimit, RequestLimit } from './request-limit.js';
import type { ExecutionContext } from '@nestjs/common';
import { RegistrationRateGuard } from './access.guard.js';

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

  it('sépare les quotas d’inscription par IP et applique un budget global de rafale', () => {
    const guard = new RegistrationRateGuard();
    const setHeader = vi.fn();
    const attempt = (ip: string) => guard.canActivate({
      switchToHttp: () => ({
        getRequest: () => ({ ip, headers: { 'x-forwarded-for': '203.0.113.1' } }),
        getResponse: () => ({ setHeader }),
      }),
    } as unknown as ExecutionContext);
    for (let i = 0; i < 6; i++) expect(attempt('192.0.2.1')).toBe(true);
    for (let i = 0; i < 12; i++) expect(() => attempt('192.0.2.1')).toThrow();
    expect(setHeader).toHaveBeenLastCalledWith('Retry-After', 60);

    for (let i = 2; i <= 11; i++) expect(attempt(`192.0.2.${i}`)).toBe(true);
    expect(() => attempt('192.0.2.12')).toThrow();
    expect(setHeader).toHaveBeenLastCalledWith('Retry-After', 5);
    vi.advanceTimersByTime(5_000);
    expect(attempt('192.0.2.12')).toBe(true);
    expect(() => attempt('192.0.2.1')).toThrow();
    expect(setHeader).toHaveBeenLastCalledWith('Retry-After', 55);
    vi.advanceTimersByTime(55_000);
    expect(attempt('192.0.2.1')).toBe(true);
    guard.onModuleDestroy();
    expect(vi.getTimerCount()).toBe(0);
  });
});
