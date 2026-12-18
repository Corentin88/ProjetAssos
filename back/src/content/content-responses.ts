import { BadRequestException, NotFoundException, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import type { MediaService } from './media.service.js';
import { pdfMime } from './pdf-document.js';
import type { BlockOwner } from './content.shared.js';

/**
 * Politique de cache des images servies par l'API.
 * - `no-cache` : le navigateur peut conserver le fichier, mais doit le revalider auprès de l'API avant
 *   chaque réutilisation. L'API revérifie alors les droits (publication, rôle administrateur) avant de
 *   répondre 304 : une révocation ou un retrait de publication prend effet immédiatement.
 * - `private` pour la médiathèque d'administration : aucun cache partagé (proxy, CDN) ne peut stocker ces réponses.
 */
export function mediaResponse(
  response: Response,
  scope: 'public' | 'private',
  file: Awaited<ReturnType<MediaService['file']>>,
) {
  response.set({
    'Cache-Control': scope === 'private' ? 'private, no-cache' : 'no-cache',
    ETag: file.etag,
  });
  if ('notModified' in file) {
    response.status(304);
    return;
  }
  return new StreamableFile(file.data, { type: file.mime });
}

function pdfDownload(mode: string) {
  if (mode !== 'view' && mode !== 'download') throw new NotFoundException();
  return mode === 'download';
}

export function pdfResponse(file: Awaited<ReturnType<MediaService['blockPdf']>>) {
  return new StreamableFile(file.stream, { type: pdfMime, length: file.length, disposition: file.disposition });
}

export async function blockPdfResponse(media: MediaService, owner: BlockOwner, blockId: string, mode: string, admin: boolean, slide?: number, page?: number) {
  if (mode === 'info' || mode === 'page' || mode === 'hd') {
    if (mode !== 'info' && page === undefined) throw new BadRequestException();
    const result = await media.blockPdfRaster(owner, blockId, admin, mode === 'info' ? undefined : page, slide, mode === 'hd');
    return Buffer.isBuffer(result) ? new StreamableFile(result, { type: 'image/webp' }) : result;
  }
  return pdfResponse(await media.blockPdf(owner, blockId, pdfDownload(mode), admin, slide));
}
