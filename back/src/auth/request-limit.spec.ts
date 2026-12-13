import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpRequestLimit, mediaReadPath, RequestLimit } from './request-limit.js';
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
    expect(limit['general']['windows'].size).toBe(0);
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

  it('compte les lectures d’images dans un quota distinct du quota général', () => {
    const limit = new HttpRequestLimit();
    const id = '0b7c5d0e-7a52-4d9f-9a8a-0d6b8a3c2f11';
    // 600 miniatures pour une même IP : le quota général reste intact pour les autres appels de l’API.
    for (let i = 0; i < 600; i++)
      expect(limit.retryAfter('192.0.2.7', 'GET', `/admin/content/media/${id}/thumbnail`)).toBe(0);
    expect(limit.retryAfter('192.0.2.7', 'GET', '/content/articles')).toBe(0);
    // Le quota des images reste une protection : la 601ᵉ lecture est refusée.
    expect(limit.retryAfter('192.0.2.7', 'GET', `/media/${id}`)).toBeGreaterThan(0);
    // Le quota général continue de s’appliquer à toutes les autres routes, y compris les écritures sur les médias.
    for (let i = 1; i < 180; i++) expect(limit.retryAfter('192.0.2.7', 'POST', `/admin/content/media/${id}/replace`)).toBe(0);
    expect(limit.retryAfter('192.0.2.7', 'GET', '/admin/content/media')).toBeGreaterThan(0);
    limit.onModuleDestroy();
  });

  it('ne classe comme lecture d’image que les routes de fichiers identifiées', () => {
    const id = '0b7c5d0e-7a52-4d9f-9a8a-0d6b8a3c2f11';
    expect(mediaReadPath.test(`/media/${id}`)).toBe(true);
    expect(mediaReadPath.test(`/admin/content/media/${id}/file`)).toBe(true);
    expect(mediaReadPath.test(`/admin/content/media/${id}/thumbnail`)).toBe(true);
    expect(mediaReadPath.test(`/media/${id}/variants/768`)).toBe(true);
    for (const path of ['/admin/content/media', `/admin/content/media/${id}`, `/admin/content/media/${id}/pdf`,
      '/media/../auth/login', `/media/${id}/extra`, `/media/${id}/variants`, `/media/${id}/variants/12345`, '/auth/login'])
      expect(mediaReadPath.test(path)).toBe(false);
  });
});
