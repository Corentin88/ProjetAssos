import { randomUUID } from 'node:crypto';
import { mkdir, unlink } from 'node:fs/promises';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException,
  ServiceUnavailableException, StreamableFile } from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { DocumentMedia, Media, Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { SessionService } from '../auth/session.service.js';
import type { Principal } from '../auth/session.service.js';
import { documentStorageDirectory, storedFilePath } from '../storage-paths.js';
import { openStoredFile, readStoredFile, writeStoredFileDurably } from '../stored-file.js';
import { lockAdmin } from '../auth/admin-lock.js';
import { contentLog, lockMediaFolder } from './content.shared.js';
import type { BlockOwner } from './content.shared.js';
import { documentWorkerSocket } from '../config/runtime.module.js';
import { DocumentPageLimitError, DocumentRejectedError, documentSizeLimit, isDocumentExtension, isTextDocument, textPreview, validatedDocument } from './document-input.js';
import type { DocumentUpload } from './document-input.js';
import { inspectDocument } from './document-worker.js';
import { pdfDisposition, pdfMime, validatePdfUpload } from './pdf-document.js';
import { pdfPageCount, renderPdfPage } from './pdf-render.js';
import { assertMediaNameFree, mediaNameConflict, mediaNameIndex, violatesIndex } from './media-names.js';

export const documentLibrary = { type: 'DOCUMENT', format: 'DOCUMENT', path: { startsWith: 'documents/' },
  document: { is: { blockedAt: null } } } satisfies Prisma.MediaWhereInput;
export const documentMediaLibrary = { type: 'DOCUMENT', format: 'DOCUMENT', path: { startsWith: 'documents/' },
  document: { isNot: null } } satisfies Prisma.MediaWhereInput;

export function resolveDocumentPath(key: string) {
  const path = storedFilePath('documents', key);
  if (!path) throw new NotFoundException();
  return path;
}

export function documentListItem(media: Pick<Media, 'id' | 'name' | 'createdAt' | 'folderId' | 'sizeBytes' | 'originalName'>,
  document: Pick<DocumentMedia, 'extension' | 'previewStatus' | 'blockedAt'>) {
  return {
    type: 'DOCUMENT' as const, id: media.id, nom: media.name, folderId: media.folderId, createdAt: media.createdAt,
    tailleKo: Math.max(1, Math.round(Number(media.sizeBytes) / 1024)), sizeBytes: Number(media.sizeBytes),
    originalName: media.originalName ?? media.name,
    extension: document.extension, previewStatus: document.previewStatus, blocked: Boolean(document.blockedAt),
  };
}

type DocumentReference = { owner: BlockOwner; blockId: string };
const maxAttempts = 3;
// Valeur de last_error (40 caractères au plus) exposée au client pour expliquer l'échec de l'aperçu.
const documentPageLimitFailure = 'too-many-pages';
// Supérieur à la somme des délais de conversion et des contrôles structurels du PDF.
const leaseMs = 180_000;

@Injectable()
export class DocumentsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DocumentsService.name);
  private timer?: ReturnType<typeof setInterval>;
  private processing?: Promise<void>;

  constructor(private readonly prisma: PrismaService, private readonly sessions: SessionService) {}

  onModuleInit() {
    if (!documentWorkerSocket) return;
    this.timer = setInterval(() => {
      this.processing ??= this.convertNext().catch(() => this.logger.warn('La file des aperçus documentaires est indisponible.'))
        .finally(() => { this.processing = undefined; });
    }, 3_000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.processing;
  }

  async upload(actor: Principal, file: DocumentUpload | undefined, displayName: string, folderId?: string) {
    let input: ReturnType<typeof validatedDocument>;
    let name: string;
    try {
      input = validatedDocument(file);
      name = displayName.trim() || input.originalName;
      // Nom déjà pris : refus avant le contrôle structurel par le worker, le traitement le plus coûteux.
      await assertMediaNameFree(this.prisma, name, folderId);
      if (isTextDocument(input.extension)) textPreview(input.data, input.extension);
      else await inspectDocument(input.data, input.extension);
    } catch (error) {
      // Refus par défaut : un contrôle structurel indisponible refuse l'import au lieu de l'accepter sans contrôle.
      // Un conflit de nom n'est pas un refus de format : il n'est pas journalisé comme tel.
      if (!(error instanceof ConflictException)) this.logger.warn({
        event: error instanceof ServiceUnavailableException ? 'controle_document_indisponible' : 'document_refuse',
      });
      throw error;
    }

    const path = `documents/${randomUUID()}.${input.extension}`;
    await mkdir(documentStorageDirectory, { recursive: true, mode: 0o700 });
    await writeStoredFileDurably(resolveDocumentPath(path), input.data);
    try {
      return await this.prisma.$transaction(async tx => {
        await lockAdmin(tx, this.sessions, actor);
        await lockMediaFolder(tx, folderId);
        await assertMediaNameFree(tx, name, folderId);
        const document = await tx.documentMedia.create({
          data: {
            extension: input.extension, mimeType: input.mimeType,
            uploadedBy: { connect: { id: actor.userId } },
            previewStatus: isTextDocument(input.extension) ? 'READY' : 'PENDING',
            media: { create: { type: 'DOCUMENT', format: 'DOCUMENT', name,
              originalName: input.originalName, path, sizeBytes: BigInt(input.data.length), folderId } },
          },
          include: { media: true },
        });
        await contentLog(tx, actor.userId, 'MEDIA', document.mediaId, 'CREATE', 'Document accepté après validation du format et de la structure.');
        return documentListItem(document.media, document);
      });
    } catch (error) {
      // Une réponse PostgreSQL perdue après le commit ne doit pas faire supprimer l'original.
      const saved = await this.prisma.media.findUnique({ where: { path }, select: { id: true } }).catch(() => undefined);
      if (saved === null) await unlink(resolveDocumentPath(path)).catch(() => {});
      if (violatesIndex(error, mediaNameIndex)) throw await mediaNameConflict(this.prisma, name, folderId);
      throw error;
    }
  }

  async access(mediaId: string, mode: string, page: number | undefined, reference?: DocumentReference) {
    const document = await this.prisma.documentMedia.findFirst({
      where: {
        mediaId, blockedAt: null, media: { type: 'DOCUMENT', format: 'DOCUMENT' },
        // Le document doit figurer dans ce bloc : bloc d'un article publié ou de la page Association.
        ...(reference?.owner.kind === 'article' && { blocks: { some: { blockId: reference.blockId, block: {
          type: 'DOCUMENT',
          version: { kind: 'PUBLISHED', articleId: reference.owner.id, article: { status: 'PUBLISHED' } },
        } } } }),
        ...(reference?.owner.kind === 'association' && { associationBlocks: { some: { blockId: reference.blockId, block: {
          type: 'DOCUMENT',
        } } } }),
      },
      include: { media: true },
    });
    if (!document) throw new NotFoundException();
    // Seul le dépassement de pages est exposé : la cause, actionnable par l'administrateur, ne révèle rien d'interne.
    if (mode === 'status') return {
      status: document.previewStatus, originalName: document.media.originalName,
      ...(document.previewStatus === 'FAILED' && document.lastError === documentPageLimitFailure && { failure: documentPageLimitFailure }),
    };
    if (mode === 'file') {
      const { file, size } = await openStoredFile(resolveDocumentPath(document.media.path), documentSizeLimit(document.extension))
        .catch(() => { throw new NotFoundException(); });
      return new StreamableFile(file.createReadStream(), {
        type: document.mimeType, length: size,
        disposition: pdfDisposition(document.media.originalName ?? document.media.name, true),
      });
    }
    if (document.previewStatus !== 'READY') throw new NotFoundException('Prévisualisation indisponible.');
    if (mode === 'text' && isTextDocument(document.extension)) {
      // 20 000 lignes CSV par pages de 50, plus les coupures dues aux 2 millions de caractères au plus.
      if (page !== undefined && (!Number.isInteger(page) || page < 1 || page > 500)) throw new BadRequestException();
      const data = await readStoredFile(resolveDocumentPath(document.media.path), documentSizeLimit(document.extension))
        .catch(() => { throw new NotFoundException(); });
      return textPreview(data, document.extension, page);
    }
    if (!document.previewPath || !document.previewPages) throw new NotFoundException();
    if (mode === 'info') return { pages: document.previewPages };
    if ((mode === 'page' || mode === 'hd') && page !== undefined && page >= 1 && page <= document.previewPages)
      return new StreamableFile(await renderPdfPage(resolveDocumentPath(document.previewPath), page, mode), { type: 'image/png' });
    throw new NotFoundException();
  }

  async retry(actor: Principal, mediaId: string) {
    await this.prisma.$transaction(async tx => {
      await lockAdmin(tx, this.sessions, actor);
      const reset = await tx.documentMedia.updateMany({
        where: { mediaId, blockedAt: null, previewStatus: 'FAILED' },
        data: { previewStatus: 'PENDING', attempts: 0, lastError: null },
      });
      if (!reset.count) throw new ConflictException('Ce document ne peut pas être remis en conversion.');
      await contentLog(tx, actor.userId, 'MEDIA', mediaId, 'UPDATE', 'Nouvelle tentative de prévisualisation documentaire.');
    });
  }

  private async convertNext() {
    const now = new Date();
    const expired = new Date(now.getTime() - leaseMs);
    await this.prisma.documentMedia.updateMany({
      where: { previewStatus: 'PROCESSING', claimedAt: { lte: expired }, attempts: { gte: maxAttempts } },
      data: { previewStatus: 'FAILED', claimedAt: null, lastError: 'interrupted' },
    });
    const ready = {
      blockedAt: null, attempts: { lt: maxAttempts },
      OR: [{ previewStatus: 'PENDING' }, { previewStatus: 'PROCESSING', claimedAt: { lte: expired } }],
    } satisfies Prisma.DocumentMediaWhereInput;
    const candidate = await this.prisma.documentMedia.findFirst({
      where: ready, orderBy: [{ attempts: 'asc' }, { validatedAt: 'asc' }], include: { media: { select: { path: true } } },
    });
    if (!candidate) return;
    const claim = await this.prisma.documentMedia.updateMany({
      where: { ...ready, mediaId: candidate.mediaId },
      data: { previewStatus: 'PROCESSING', claimedAt: now, attempts: { increment: 1 } },
    });
    if (!claim.count) return;
    const ownsLease = { mediaId: candidate.mediaId, previewStatus: 'PROCESSING', claimedAt: now } as const;
    let path: string | undefined;
    let validatingOriginal = true;
    try {
      const { extension } = candidate;
      if (!isDocumentExtension(extension) || isTextDocument(extension)) throw new Error('Format non convertible.');
      const original = await readStoredFile(resolveDocumentPath(candidate.media.path), documentSizeLimit(extension));
      const pdf = await inspectDocument(original, extension, true);
      validatingOriginal = false;
      validatePdfUpload({ buffer: pdf, mimetype: pdfMime, originalname: 'aperçu.pdf' });
      path = `documents/${randomUUID()}.pdf`;
      await writeStoredFileDurably(resolveDocumentPath(path), pdf);
      const pages = await pdfPageCount(resolveDocumentPath(path));
      const saved = await this.prisma.documentMedia.updateMany({
        where: ownsLease, data: { previewStatus: 'READY', previewPath: path, previewPages: pages, claimedAt: null, lastError: null },
      });
      if (!saved.count) await unlink(resolveDocumentPath(path)).catch(() => {});
    } catch (error) {
      // Un refus du worker sur l'original le bloque ; un aperçu trop long laisse l'original disponible.
      const tooLong = error instanceof DocumentPageLimitError;
      const blocked = validatingOriginal && error instanceof DocumentRejectedError && !tooLong;
      if (path) {
        const key = path;
        const saved = await this.prisma.documentMedia.findUnique({ where: { previewPath: key }, select: { mediaId: true } }).catch(() => undefined);
        if (saved === null) await unlink(resolveDocumentPath(key)).catch(() => {});
        if (saved) return;
      }
      this.logger.warn({
        event: tooLong ? 'apercu_document_trop_long' : blocked ? 'document_bloque_apres_controle' : 'apercu_document_indisponible',
        mediaId: candidate.mediaId,
      });
      await this.prisma.documentMedia.updateMany({
        where: ownsLease,
        data: {
          previewStatus: 'FAILED', claimedAt: null,
          lastError: tooLong ? documentPageLimitFailure : blocked ? 'unsafe-original' : 'preview-failed',
          ...(blocked && { blockedAt: new Date() }),
        },
      });
    }
  }
}
