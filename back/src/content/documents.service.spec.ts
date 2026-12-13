import { mkdir, unlink } from 'node:fs/promises';
import { ConflictException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Principal, SessionService } from '../auth/session.service.js';
import type { PrismaService } from '../prisma/prisma.module.js';
import { readStoredFile, writeStoredFileDurably } from '../stored-file.js';
import { lockAdmin } from '../auth/admin-lock.js';
import { contentLog } from './content.shared.js';
import { DocumentPageLimitError, DocumentRejectedError } from './document-input.js';
import { inspectDocument } from './document-worker.js';
import { DocumentsService, resolveDocumentPath } from './documents.service.js';
import { pdfPageCount } from './pdf-render.js';

vi.mock('node:fs/promises', async importOriginal => ({
  ...await importOriginal<typeof import('node:fs/promises')>(),
  mkdir: vi.fn(),
  unlink: vi.fn(),
}));
vi.mock('../config/runtime.module.js', async importOriginal => ({
  ...await importOriginal<typeof import('../config/runtime.module.js')>(),
  documentWorkerSocket: '/run/document-worker/validation.sock',
}));
vi.mock('../stored-file.js', () => ({
  openStoredFile: vi.fn(),
  readStoredFile: vi.fn(),
  writeStoredFileDurably: vi.fn(),
}));
vi.mock('./content.shared.js', () => ({ contentLog: vi.fn(), lockMediaFolder: vi.fn() }));
vi.mock('../auth/admin-lock.js', () => ({ lockAdmin: vi.fn() }));
vi.mock('./document-worker.js', () => ({ inspectDocument: vi.fn() }));
vi.mock('./pdf-render.js', () => ({ pdfPageCount: vi.fn(), renderPdfPage: vi.fn() }));

const actor: Principal = { role: 'ADMIN', userId: 'admin', sessionId: 'session' };
const original = Buffer.from(String.raw`{\rtf1\ansi Document de validation\par}`);
const file = { buffer: original, originalname: 'notes.rtf', mimetype: 'application/rtf' };
const candidate = {
  mediaId: 'document-test', extension: 'rtf',
  media: { path: 'documents/12345678-0000-0000-0000-123456789abc.rtf' },
};
const originalPath = resolveDocumentPath(candidate.media.path);
const clock = new Date('2026-12-04T10:00:00Z');
const pdfHeader = '%PDF-1.7\n';
const validPdf = Buffer.from(`${pdfHeader}xref\n0 0\nstartxref\n${pdfHeader.length}\n%%EOF\n`);

function fixture() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    media: { findUnique: vi.fn() },
    documentMedia: {
      create: vi.fn(), findFirst: vi.fn().mockResolvedValue(candidate),
      findUnique: vi.fn().mockResolvedValue(null), updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const transaction = vi.fn(async (callback: (database: typeof tx) => Promise<unknown>) => callback(tx));
  const prisma = { ...tx, $transaction: transaction } as unknown as PrismaService;
  const sessions = {} as SessionService;
  return { ...tx, transaction, sessions, service: new DocumentsService(prisma, sessions) };
}

describe('Gestion des documents et de leurs aperçus', () => {
  let context: ReturnType<typeof fixture>;
  const tick = () => vi.advanceTimersByTimeAsync(3_000);

  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(clock);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    vi.mocked(unlink).mockResolvedValue(undefined);
    vi.mocked(readStoredFile).mockResolvedValue(original);
    vi.mocked(inspectDocument).mockResolvedValue(validPdf);
    vi.mocked(pdfPageCount).mockResolvedValue(2);
    context = fixture();
  });

  afterEach(async () => {
    await context.service.onModuleDestroy();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('refuse un import sans validation du worker, avant toute écriture', async () => {
    vi.mocked(inspectDocument).mockRejectedValue(new ServiceUnavailableException());
    await expect(context.service.upload(actor, file, '')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(inspectDocument).toHaveBeenCalledWith(original, 'rtf');
    expect(mkdir).not.toHaveBeenCalled();
    expect(writeStoredFileDurably).not.toHaveBeenCalled();
    expect(context.transaction).not.toHaveBeenCalled();
  });

  it('conserve les octets d’origine et met un document validé en attente de conversion', async () => {
    context.documentMedia.create.mockResolvedValue({
      mediaId: candidate.mediaId, extension: 'rtf', previewStatus: 'PENDING', blockedAt: null,
      media: { id: candidate.mediaId, name: 'Compte rendu', originalName: file.originalname, sizeBytes: BigInt(original.length) },
    });
    await expect(context.service.upload(actor, file, 'Compte rendu')).resolves.toMatchObject({ previewStatus: 'PENDING' });
    expect(writeStoredFileDurably).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/\.rtf$/), original);
    expect(context.documentMedia.create).toHaveBeenCalledExactlyOnceWith({
      data: expect.objectContaining({
        previewStatus: 'PENDING',
        media: { create: expect.objectContaining({ type: 'DOCUMENT', name: 'Compte rendu', originalName: file.originalname }) },
      }),
      include: { media: true },
    });
    expect(unlink).not.toHaveBeenCalled();
  });

  it.each([
    ['absence confirmée', null, true],
    ['commit confirmé', { id: candidate.mediaId }, false],
    ['résultat indéterminé', undefined, false],
  ] as const)('compense un import interrompu seulement si l’absence en base est certaine (%s)', async (_label, saved, remove) => {
    const failure = new Error('Résultat de transaction absent');
    context.transaction.mockRejectedValue(failure);
    if (saved === undefined) context.media.findUnique.mockRejectedValue(new Error('Base indisponible'));
    else context.media.findUnique.mockResolvedValue(saved);
    await expect(context.service.upload(actor, file, '')).rejects.toBe(failure);
    const path = vi.mocked(writeStoredFileDurably).mock.calls[0][0];
    expect(writeStoredFileDurably).toHaveBeenCalledWith(path, original);
    expect(context.media.findUnique).toHaveBeenCalledWith({
      where: { path: `documents/${path.split(/[\\/]/).at(-1)}` }, select: { id: true },
    });
    if (remove) expect(unlink).toHaveBeenCalledExactlyOnceWith(path);
    else expect(unlink).not.toHaveBeenCalled();
  });

  it('réserve le document et publie le PDF uniquement après contrôle de ses pages', async () => {
    context.service.onModuleInit();
    await tick();
    const { updateMany, findFirst } = context.documentMedia;
    const now = new Date(clock.getTime() + 3_000);
    const expired = new Date(now.getTime() - 180_000);
    const eligible = {
      blockedAt: null, attempts: { lt: 3 },
      OR: [{ previewStatus: 'PENDING' }, { previewStatus: 'PROCESSING', claimedAt: { lte: expired } }],
    };
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: eligible }));
    expect(updateMany).toHaveBeenNthCalledWith(1, {
      where: { previewStatus: 'PROCESSING', claimedAt: { lte: expired }, attempts: { gte: 3 } },
      data: { previewStatus: 'FAILED', claimedAt: null, lastError: 'interrupted' },
    });
    expect(updateMany).toHaveBeenNthCalledWith(2, {
      where: { ...eligible, mediaId: candidate.mediaId },
      data: { previewStatus: 'PROCESSING', claimedAt: now, attempts: { increment: 1 } },
    });
    expect(inspectDocument).toHaveBeenCalledExactlyOnceWith(original, 'rtf', true);
    const [[path]] = vi.mocked(pdfPageCount).mock.calls;
    expect(writeStoredFileDurably).toHaveBeenCalledExactlyOnceWith(path, validPdf);
    expect(updateMany).toHaveBeenNthCalledWith(3, {
      where: { mediaId: candidate.mediaId, previewStatus: 'PROCESSING', claimedAt: now },
      data: { previewStatus: 'READY', previewPath: `documents/${path.split(/[\\/]/).at(-1)}`, previewPages: 2, claimedAt: null, lastError: null },
    });
    expect(vi.mocked(pdfPageCount).mock.invocationCallOrder[0]).toBeLessThan(updateMany.mock.invocationCallOrder[2]);
    expect(unlink).not.toHaveBeenCalled();
  });

  it('abandonne le travail si une autre instance a déjà réservé le document', async () => {
    context.documentMedia.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 0 });
    context.service.onModuleInit();
    await tick();
    expect(context.documentMedia.updateMany).toHaveBeenCalledTimes(2);
    expect(readStoredFile).not.toHaveBeenCalled();
    expect(inspectDocument).not.toHaveBeenCalled();
  });

  it('traite un seul élément tant que la conversion du précédent est en cours', async () => {
    let finish!: (pdf: typeof validPdf) => void;
    vi.mocked(inspectDocument).mockReturnValueOnce(new Promise<typeof validPdf>(resolve => { finish = resolve; }));
    context.service.onModuleInit();
    try {
      await tick();
      await tick();
      expect(context.documentMedia.findFirst).toHaveBeenCalledTimes(1);
      expect(inspectDocument).toHaveBeenCalledTimes(1);
      expect(context.documentMedia.updateMany).toHaveBeenCalledTimes(2);
    } finally {
      finish(validPdf);
    }
  });

  it('bloque un original refusé sans effacer le fichier', async () => {
    vi.mocked(inspectDocument).mockRejectedValue(new DocumentRejectedError('Format refusé'));
    context.service.onModuleInit();
    await tick();
    expect(context.documentMedia.updateMany).toHaveBeenLastCalledWith({
      where: { mediaId: candidate.mediaId, previewStatus: 'PROCESSING', claimedAt: expect.any(Date) },
      data: { previewStatus: 'FAILED', claimedAt: null, lastError: 'unsafe-original', blockedAt: expect.any(Date) },
    });
    expect(unlink).not.toHaveBeenCalled();
    expect(writeStoredFileDurably).not.toHaveBeenCalled();
  });

  it('signale un aperçu de plus de 200 pages sans bloquer l’original', async () => {
    vi.mocked(inspectDocument).mockRejectedValue(new DocumentPageLimitError());
    // Retourne l'espion déjà posé dans beforeEach.
    const warn = vi.spyOn(Logger.prototype, 'warn');
    context.service.onModuleInit();
    await tick();
    expect(context.documentMedia.updateMany).toHaveBeenLastCalledWith({
      where: { mediaId: candidate.mediaId, previewStatus: 'PROCESSING', claimedAt: expect.any(Date) },
      data: { previewStatus: 'FAILED', claimedAt: null, lastError: 'too-many-pages' },
    });
    expect(warn).toHaveBeenCalledWith({ event: 'apercu_document_trop_long', mediaId: candidate.mediaId });
    expect(writeStoredFileDurably).not.toHaveBeenCalled();
    expect(unlink).not.toHaveBeenCalled();
  });

  it.each([
    ['FAILED', 'too-many-pages', { failure: 'too-many-pages' }],
    ['FAILED', 'preview-failed', {}],
    ['FAILED', 'unsafe-original', {}],
    ['PENDING', 'too-many-pages', {}],
  ] as const)('expose seulement le dépassement de pages dans le statut (%s, %s)', async (previewStatus, lastError, extra) => {
    context.documentMedia.findFirst.mockResolvedValueOnce({
      ...candidate, previewStatus, lastError, media: { ...candidate.media, originalName: 'long.odt' },
    });
    await expect(context.service.access(candidate.mediaId, 'status', undefined))
      .resolves.toStrictEqual({ status: previewStatus, originalName: 'long.odt', ...extra });
  });

  it('refuse un résultat invalide avant son stockage et conserve l’original', async () => {
    vi.mocked(inspectDocument).mockResolvedValue(Buffer.from('Résultat incomplet'));
    context.service.onModuleInit();
    await tick();
    expect(context.documentMedia.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: { previewStatus: 'FAILED', claimedAt: null, lastError: 'preview-failed' },
    }));
    expect(writeStoredFileDurably).not.toHaveBeenCalled();
    expect(unlink).not.toHaveBeenCalled();
  });

  it.each(['contrôle PDF échoué', 'réservation perdue'] as const)('nettoie seulement son aperçu si le résultat ne peut être publié (%s)', async reason => {
    if (reason === 'contrôle PDF échoué') vi.mocked(pdfPageCount).mockRejectedValue(new ServiceUnavailableException());
    else context.documentMedia.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    context.service.onModuleInit();
    await tick();
    const [[path]] = vi.mocked(writeStoredFileDurably).mock.calls;
    expect(path).not.toBe(originalPath);
    expect(unlink).toHaveBeenCalledExactlyOnceWith(path);
    if (reason === 'contrôle PDF échoué') expect(context.documentMedia.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: { previewStatus: 'FAILED', claimedAt: null, lastError: 'preview-failed' },
    }));
    else expect(context.documentMedia.updateMany).toHaveBeenCalledTimes(3);
  });

  it('conserve l’aperçu quand la réponse de publication est perdue après le commit', async () => {
    context.documentMedia.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 })
      .mockRejectedValueOnce(new Error('Réponse perdue'));
    context.documentMedia.findUnique.mockResolvedValue({ mediaId: candidate.mediaId });
    context.service.onModuleInit();
    await tick();
    expect(context.documentMedia.findUnique).toHaveBeenCalledOnce();
    expect(context.documentMedia.updateMany).toHaveBeenCalledTimes(3);
    expect(unlink).not.toHaveBeenCalled();
  });

  it('réinitialise les tentatives manuelles pour un document en échec et accessible', async () => {
    await context.service.retry(actor, candidate.mediaId);
    expect(lockAdmin).toHaveBeenCalledWith(expect.anything(), context.sessions, actor);
    expect(context.documentMedia.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { mediaId: candidate.mediaId, blockedAt: null, previewStatus: 'FAILED' },
      data: { previewStatus: 'PENDING', attempts: 0, lastError: null },
    });
    expect(contentLog).toHaveBeenCalledOnce();
  });

  it('refuse la relance si la condition de mise à jour ne tient plus', async () => {
    context.documentMedia.updateMany.mockResolvedValue({ count: 0 });
    await expect(context.service.retry(actor, candidate.mediaId)).rejects.toBeInstanceOf(ConflictException);
    expect(contentLog).not.toHaveBeenCalled();
  });
});
