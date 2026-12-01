import { HttpException, HttpStatus } from '@nestjs/common';
import sharp from 'sharp';
import { imageFormat } from './content/image-format.js';

/**
 * Refus d'une image importée. Le message est rédigé par le code et transmis tel quel au client :
 * il ne contient ni chemin de stockage ni détail d'exception.
 */
export class ImageRejectedError extends HttpException {
  constructor(message: string, status: HttpStatus) {
    super(message, status);
  }
}

const acceptedFormats = 'JPEG, PNG ou WebP';
const megapixels = (pixels: number) =>
  `${(pixels / 1_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} millions de pixels`;

// Exemples lisibles pour les limites configurées (médiathèque et avatars).
const dimensionExamples: Record<number, string> = { 24_000_000: '6000 × 4000', 16_000_000: '4000 × 4000' };

export const imageRejections = {
  empty: () => new ImageRejectedError('Aucun fichier reçu.', HttpStatus.BAD_REQUEST),
  format: () =>
    new ImageRejectedError(
      `Format non accepté. Importez une image ${acceptedFormats}.`,
      HttpStatus.UNSUPPORTED_MEDIA_TYPE,
    ),
  animated: () =>
    new ImageRejectedError(
      'Les images animées ou à plusieurs pages ne sont pas acceptées.',
      HttpStatus.UNSUPPORTED_MEDIA_TYPE,
    ),
  corrupted: () =>
    new ImageRejectedError(
      `Le fichier est endommagé ou ne correspond pas à une image ${acceptedFormats} valide.`,
      HttpStatus.UNPROCESSABLE_ENTITY,
    ),
  dimensions: (width: number, height: number, maxPixels: number) =>
    new ImageRejectedError(
      `Dimensions trop grandes : ${width} × ${height} pixels, soit ${megapixels(width * height)}. ` +
        `Le maximum est de ${megapixels(maxPixels)}${dimensionExamples[maxPixels] ? ` (par exemple ${dimensionExamples[maxPixels]} pixels)` : ''}.`,
      HttpStatus.UNPROCESSABLE_ENTITY,
    ),
  outputTooLarge: (maxMiB: number) =>
    new ImageRejectedError(
      `L’image dépasse ${maxMiB} Mo après traitement. Réduisez ses dimensions ou sa qualité.`,
      HttpStatus.PAYLOAD_TOO_LARGE,
    ),
};

/**
 * Contrôle l'en-tête d'une image avant tout décodage des pixels, puis prépare le décodeur borné.
 * L'ordre des contrôles permet d'indiquer le motif réel du refus : fichier vide, format, image
 * animée, en-tête illisible, puis nombre de pixels. `limitInputPixels` reste actif au décodage.
 */
export async function openImageInput(buffer: Buffer | undefined, maxPixels: number) {
  if (!buffer?.length) throw imageRejections.empty();
  const format = imageFormat(buffer);
  if (!format) throw imageRejections.format();
  // La lecture des métadonnées ne décode que l'en-tête : elle reste peu coûteuse même pour une image géante.
  const metadata = await sharp(buffer, { limitInputPixels: false })
    .metadata()
    .catch(() => {
      throw imageRejections.corrupted();
    });
  if (metadata.format !== format || !metadata.width || !metadata.height)
    throw imageRejections.corrupted();
  if ((metadata.pages ?? 1) !== 1) throw imageRejections.animated();
  if (metadata.width * metadata.height > maxPixels)
    throw imageRejections.dimensions(metadata.width, metadata.height, maxPixels);
  return {
    format,
    image: sharp(buffer, { limitInputPixels: maxPixels, failOn: 'warning' }),
  };
}

/** Un échec de Sharp pendant le décodage signale un fichier tronqué ou incohérent. */
export async function processImage(run: () => Promise<Buffer>) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof HttpException) throw error;
    throw imageRejections.corrupted();
  }
}
