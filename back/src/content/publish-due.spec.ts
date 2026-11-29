import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionService } from '../auth/session.service.js';
import type { PrismaService } from '../prisma/prisma.module.js';
import { ArticlesService } from './articles.service.js';
import type { TrailsService } from './trails.js';

const id = '00000000-0000-4000-a000-000000000001';
const scheduledAt = new Date('2026-12-01T08:00:00Z');

function scheduler(due: { id: string; scheduledAt: Date }[], lockedRows: () => { id: string }[]) {
  const prisma = {
    article: { findMany: vi.fn(async () => due) },
    $transaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>) =>
      work({ $queryRaw: vi.fn(async () => lockedRows()) })),
  } as unknown as PrismaService;
  const service = new ArticlesService(prisma, {} as SessionService, {} as TrailsService);
  const internals = service as unknown as {
    publishDue(): Promise<void>; promote: (...args: unknown[]) => Promise<void>; find: (...args: unknown[]) => Promise<unknown>;
  };
  const promote = vi.spyOn(internals, 'promote').mockResolvedValue();
  vi.spyOn(internals, 'find').mockResolvedValue({ id });
  const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  return { run: () => internals.publishDue(), promote, warn, log };
}

afterEach(() => vi.restoreAllMocks());

describe('Ordonnanceur des publications programmées', () => {
  it('publie un article échu verrouillé, sans journal d’échec', async () => {
    const s = scheduler([{ id, scheduledAt }], () => [{ id }]);
    await s.run();
    expect(s.promote).toHaveBeenCalledTimes(1);
    expect(s.warn).not.toHaveBeenCalled();
  });

  it('ne publie pas un article retiré ou verrouillé ailleurs entre la liste et le verrou', async () => {
    const s = scheduler([{ id, scheduledAt }], () => []);
    await s.run();
    expect(s.promote).not.toHaveBeenCalled();
    expect(s.warn).not.toHaveBeenCalled();
  });

  it('journalise les tentatives 1, 2 et 4 sans message d’erreur brut, puis la reprise', async () => {
    const s = scheduler([{ id, scheduledAt }], () => [{ id }]);
    s.promote.mockRejectedValue(new TypeError('titre secret de l’article'));
    for (let attempt = 0; attempt < 5; attempt++) await s.run();
    expect(s.warn.mock.calls.map(([entry]) => (entry as { attempts: number }).attempts)).toEqual([1, 2, 4]);
    const entry = s.warn.mock.calls[0][0] as Record<string, unknown>;
    expect(entry).toMatchObject({ articleId: id, scheduledAt: scheduledAt.toISOString(), errorType: 'TypeError', attempts: 1 });
    expect(Date.parse(entry.failedAt as string)).not.toBeNaN();
    expect(JSON.stringify(s.warn.mock.calls)).not.toContain('titre secret');
    s.promote.mockResolvedValue();
    await s.run();
    expect(s.log).toHaveBeenCalledWith(expect.objectContaining({ articleId: id, failedAttempts: 5 }));
    await s.run();
    expect(s.log).toHaveBeenCalledTimes(1);
  });

  it('oublie le compteur d’un article qui n’est plus échu', async () => {
    const due = [{ id, scheduledAt }];
    const s = scheduler(due, () => [{ id }]);
    s.promote.mockRejectedValue(new Error('panne'));
    await s.run();
    due.length = 0;
    await s.run();
    due.push({ id, scheduledAt });
    await s.run();
    expect(s.warn.mock.calls.map(([entry]) => (entry as { attempts: number }).attempts)).toEqual([1, 1]);
  });
});
