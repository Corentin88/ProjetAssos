import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { connect } from 'node:net';
import { pipeline } from 'node:stream/promises';
import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import sharp from 'sharp';
import { ContentInputError } from './content-input.error.js';
import {
  PdfFrameReader, frame, frameSize, maxPage, maxPdfBytes, maxPngBytes,
  operation, parseFrame, renderDimension, requestTimeoutMs, socketPath, status,
} from './pdf-wire.js';

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function conversionError(code: number) {
  switch (code) {
    case status.invalid:
      return new ContentInputError('Ce PDF est invalide, protégé ou trop complexe pour être converti.');
    case status.unreadable:
      return new ContentInputError('La conversion de ce PDF protégé ou illisible est impossible.');
    case status.tooManyPages:
      return new ContentInputError('Ce document dépasse 200 pages. Ouvrez le PDF dans le lecteur du navigateur.');
    case status.missingPage:
      return new NotFoundException();
    default:
      return new ServiceUnavailableException();
  }
}

async function receive(reader: PdfFrameReader, code: number) {
  const response = parseFrame(await reader.bytes(frameSize));
  const maxLength = code === operation.info ? 4 : maxPngBytes;
  if (response.page !== 0 ||
      (response.code === status.ok ? response.length < 1 || response.length > maxLength : response.length !== 0))
    throw new Error('Réponse PDF invalide.');
  const data = await reader.bytes(response.length);
  if (!(await reader.atEnd())) throw new Error('Réponse PDF excédentaire.');
  return { code: response.code, data };
}

async function request(path: string, code: number, page: number) {
  // Ouverture sans suivre de lien ; O_NONBLOCK évite qu'une FIFO placée dans le volume bloque l'API.
  // Le worker ne voit jamais le volume : il reçoit les octets du PDF par le socket.
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  const file = await open(path, flags).catch(() => null);
  if (!file) throw new NotFoundException();
  try {
    const stats = await file.stat();
    if (!stats.isFile()) throw new NotFoundException();
    const { size } = stats;
    if (size < 1 || size > maxPdfBytes)
      throw new ContentInputError('Ce PDF dépasse la taille autorisée pour la conversion ou est vide.');
    const socket = connect({ path: process.env.PDF_WORKER_SOCKET ?? socketPath, allowHalfOpen: true });
    // Échéance globale (requestTimeoutMs) : détruire le socket interrompt aussi la conversion côté worker.
    const deadline = setTimeout(() => socket.destroy(new Error('Délai de conversion PDF dépassé.')), requestTimeoutMs);
    try {
      const response = receive(new PdfFrameReader(socket), code);
      socket.write(frame(code, page, size));
      const source = file.createReadStream({ start: 0, end: size - 1, autoClose: false });
      // Garder le côté émission ouvert jusqu’à la réponse. Sa fermeture signale une annulation au worker.
      const [result] = await Promise.all([response, pipeline(source, socket, { end: false })]);
      if (result.code !== status.ok) throw conversionError(result.code);
      return result.data;
    } catch (error) {
      if (error instanceof ContentInputError || error instanceof NotFoundException) throw error;
      throw new ServiceUnavailableException();
    } finally {
      clearTimeout(deadline);
      socket.destroy();
    }
  } finally {
    await file.close();
  }
}

export async function pdfPageCount(path: string) {
  const info = await request(path, operation.info, 0);
  if (info.length === 4) {
    const count = info.readUInt32BE();
    if (count >= 1 && count <= maxPage) return count;
  }
  throw new ServiceUnavailableException();
}

export type PdfRendering = 'page' | 'hd' | 'preview';

/**
 * Page rendue par le worker, décodée entièrement puis réencodée. `webp` : WebP sans perte, aux pixels
 * identiques au PNG mais environ trois fois plus léger pour une page de texte ; il sert à la consultation.
 * Les aperçus enregistrés dans la médiathèque restent en PNG.
 */
export async function renderPdfPage(path: string, page: number, rendering: PdfRendering = 'page', output: 'png' | 'webp' = 'png') {
  if (!Number.isInteger(page) || page < 1 || page > maxPage || (rendering === 'preview' && page !== 1))
    throw new NotFoundException();
  const code = operation[rendering];
  // pdftocairo peut arrondir le grand côté au pixel supérieur (3 001 px pour 3 000 demandés).
  const dimension = renderDimension[code] + 1;
  const png = await request(path, code, page);
  try {
    if (png.length < 33 || !png.subarray(0, signature.length).equals(signature) ||
        png.readUInt32BE(8) !== 13 || png.toString('ascii', 12, 16) !== 'IHDR' ||
        [png.readUInt32BE(16), png.readUInt32BE(20)].some(side => side < 1 || side > dimension))
      throw new Error('En-tête PNG invalide.');
    // Ne servir et ne stocker que le PNG reconstruit après décodage complet.
    const decoded = sharp(png, { failOn: 'warning', limitInputPixels: dimension ** 2 });
    const normalized = await (output === 'webp' ? decoded.webp({ lossless: true, effort: 4 }) : decoded.png())
      .toBuffer({ resolveWithObject: true });
    if (normalized.data.length > maxPngBytes || normalized.info.width > dimension || normalized.info.height > dimension)
      throw new Error('PNG hors limites.');
    return normalized.data;
  } catch {
    throw new ServiceUnavailableException();
  }
}
