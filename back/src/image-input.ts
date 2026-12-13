import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { defer, finalize } from 'rxjs';
import sharp from 'sharp';
import type { Metadata } from 'sharp';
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

const mebibyte = 1024 * 1024;

/** Limites des images. Le front reprend ces valeurs pour ses contrôles préalables ; le serveur fait foi. */
export const imageLimits = {
  library: { uploadBytes: 20 * mebibyte, maxPixels: 48_000_000, storedBytes: 10 * mebibyte },
  avatar: { uploadBytes: 10 * mebibyte, maxPixels: 16_000_000 },
  // AVIF fixe : décodage AV1 puis encodage WebP très gourmands (pic mesuré de 1,65 Gio à 48 Mpx avec transparence).
  avif: { maxPixels: 24_000_000 },
  // Animations (médiathèque uniquement) : budget cumulé de toutes les images décodées.
  animation: { maxFrames: 200, maxPixels: 100_000_000, maxDurationMs: 60_000 },
} as const;

const acceptedFormats = 'JPEG, PNG, WebP, AVIF ou GIF';
const megapixels = (pixels: number) =>
  `${(pixels / 1_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} millions de pixels`;

// Exemples lisibles pour les limites configurées (médiathèque et avatars).
const dimensionExamples: Record<number, string> = { 48_000_000: '8000 × 6000', 24_000_000: '6000 × 4000', 16_000_000: '4000 × 4000' };

export const imageRejections = {
  empty: () => new ImageRejectedError('Aucun fichier reçu.', HttpStatus.BAD_REQUEST),
  format: () =>
    new ImageRejectedError(
      `Format non accepté. Importez une image ${acceptedFormats}.`,
      HttpStatus.UNSUPPORTED_MEDIA_TYPE,
    ),
  heic: () =>
    new ImageRejectedError(
      'Ce format d’image n’est pas pris en charge. Convertissez votre photographie en JPEG ou PNG avant de l’importer.',
      HttpStatus.UNSUPPORTED_MEDIA_TYPE,
    ),
  animatedFormat: () =>
    new ImageRejectedError(
      'Les PNG et AVIF animés ne sont pas acceptés. Importez l’animation au format GIF ou WebP.',
      HttpStatus.UNSUPPORTED_MEDIA_TYPE,
    ),
  staticRequired: () =>
    new ImageRejectedError(
      'Les photos de profil doivent être des images fixes : les images animées ne sont pas acceptées.',
      HttpStatus.UNSUPPORTED_MEDIA_TYPE,
    ),
  corrupted: () =>
    new ImageRejectedError(
      `Le fichier est endommagé ou ne correspond pas à une image ${acceptedFormats} valide.`,
      HttpStatus.UNPROCESSABLE_ENTITY,
    ),
  dimensions: (width: number, height: number, maxPixels: number, avif = false) =>
    new ImageRejectedError(
      `Dimensions trop grandes${avif ? ' pour une image AVIF' : ''} : ${width} × ${height} pixels, soit ${megapixels(width * height)}. ` +
        `Le maximum${avif ? ' pour le format AVIF' : ''} est de ${megapixels(maxPixels)}${dimensionExamples[maxPixels] ? ` (par exemple ${dimensionExamples[maxPixels]} pixels)` : ''}.` +
        (avif ? ' Réduisez ses dimensions ou importez-la en JPEG, PNG ou WebP.' : ''),
      HttpStatus.UNPROCESSABLE_ENTITY,
    ),
  frames: (frames: number) =>
    new ImageRejectedError(
      `L’animation compte ${frames} images. Le maximum est de ${imageLimits.animation.maxFrames} images.`,
      HttpStatus.UNPROCESSABLE_ENTITY,
    ),
  animationPixels: (width: number, height: number, frames: number) =>
    new ImageRejectedError(
      `L’animation est trop lourde : ${frames} images de ${width} × ${height} pixels, soit ${megapixels(width * height * frames)} au total. ` +
        `Le maximum est de ${megapixels(imageLimits.animation.maxPixels)} cumulés : réduisez ses dimensions ou son nombre d’images.`,
      HttpStatus.UNPROCESSABLE_ENTITY,
    ),
  duration: (durationMs: number) =>
    new ImageRejectedError(
      `Un cycle de l’animation dure ${(durationMs / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} secondes. ` +
        `Le maximum est de ${imageLimits.animation.maxDurationMs / 1000} secondes.`,
      HttpStatus.UNPROCESSABLE_ENTITY,
    ),
  invalidAnimation: () =>
    new ImageRejectedError(
      'L’animation est malformée : la durée de ses images est absente ou invalide.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    ),
  outputTooLarge: (maxMiB: number) =>
    new ImageRejectedError(
      `L’image dépasse ${maxMiB} Mo après traitement. Réduisez ses dimensions ou sa qualité.`,
      HttpStatus.PAYLOAD_TOO_LARGE,
    ),
  processing: () =>
    new ImageRejectedError(
      'La conversion de l’image a échoué. Réessayez ou importez un autre fichier.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    ),
  busy: () =>
    new ImageRejectedError(
      'Une autre image est en cours de traitement. Réessayez dans quelques instants.',
      HttpStatus.SERVICE_UNAVAILABLE,
    ),
};

/** Caractéristiques d'une animation, relues après conversion pour vérifier qu'elles sont conservées. */
export type AnimationInfo = { frames: number; delay: number[]; loop: number };

/**
 * Les navigateurs affichent 100 ms pour une image de GIF annoncée à 10 ms ou moins. Cette durée
 * effective est utilisée pour le contrôle des 60 secondes et reportée dans le WebP produit, afin que
 * l'animation garde le même rythme après conversion.
 */
const effectiveDelay = (delay: number) => (delay <= 10 ? 100 : delay);

/**
 * Contrôle l'en-tête d'une image avant tout décodage des pixels, puis prépare le décodeur borné.
 * L'ordre des contrôles permet d'indiquer le motif réel du refus : fichier vide, format, image
 * animée, en-tête illisible, puis nombre de pixels. `limitInputPixels` reste actif au décodage.
 */
export async function openImageInput(
  buffer: Buffer | undefined,
  rules: { maxPixels: number; allowAnimation: boolean },
) {
  if (!buffer?.length) throw imageRejections.empty();
  const format = imageFormat(buffer);
  if (!format) throw imageRejections.format();
  if (format === 'heic') throw imageRejections.heic();
  if (format === 'unsupported-animation')
    throw rules.allowAnimation ? imageRejections.animatedFormat() : imageRejections.staticRequired();
  // La lecture des métadonnées ne décode que les en-têtes : elle reste peu coûteuse même pour une image géante.
  const metadata = await sharp(buffer, { limitInputPixels: false })
    .metadata()
    .catch(() => {
      throw imageRejections.corrupted();
    });
  // Sharp nomme `heif` le conteneur d'une image AVIF : seul le codec AV1 est accepté.
  const consistent = format === 'avif'
    ? metadata.format === 'heif' && metadata.compression === 'av1'
    : metadata.format === format;
  if (!consistent || !metadata.width || !metadata.height)
    throw imageRejections.corrupted();
  // Sans l'option `animated`, `height` est déjà la hauteur d'une seule image de l'animation.
  const { width, height } = metadata;
  const frames = metadata.pages ?? 1;
  // Plafond propre à l'AVIF, contrôlé sur l'en-tête puis imposé au décodeur par `limitInputPixels`.
  const avifLimited = format === 'avif' && imageLimits.avif.maxPixels < rules.maxPixels;
  const maxPixels = avifLimited ? imageLimits.avif.maxPixels : rules.maxPixels;
  if (width * height > maxPixels)
    throw imageRejections.dimensions(width, height, maxPixels, avifLimited);
  const animation = frames > 1 ? checkAnimation(format, metadata, rules.allowAnimation) : undefined;
  return {
    format,
    animation,
    image: sharp(buffer, {
      // Pour une animation, Sharp décode toutes les images empilées : la limite porte alors sur le total.
      limitInputPixels: animation ? imageLimits.animation.maxPixels : maxPixels,
      failOn: 'warning',
      animated: Boolean(animation),
    }),
  };
}

function checkAnimation(format: string, metadata: Metadata, allowed: boolean): AnimationInfo {
  // Une image AVIF ou JPEG à plusieurs images n'est pas une animation acceptée.
  if (format !== 'gif' && format !== 'webp')
    throw allowed ? imageRejections.animatedFormat() : imageRejections.staticRequired();
  if (!allowed) throw imageRejections.staticRequired();
  const { width, height, pages: frames = 1, delay, loop = 0 } = metadata;
  const limits = imageLimits.animation;
  if (frames > limits.maxFrames) throw imageRejections.frames(frames);
  if (width * height * frames > limits.maxPixels)
    throw imageRejections.animationPixels(width, height, frames);
  if (!delay || delay.length !== frames || delay.some(value => !Number.isInteger(value) || value < 0))
    throw imageRejections.invalidAnimation();
  const effective = delay.map(effectiveDelay);
  const duration = effective.reduce((total, value) => total + value, 0);
  if (duration > limits.maxDurationMs) throw imageRejections.duration(duration);
  return { frames, delay: effective, loop };
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
/** Instant de début de chaque image, en millisecondes depuis le début du cycle. */
const startTimes = (delays: number[]) => delays.map((_, index) => sum(delays.slice(0, index)));

/**
 * Vérifie qu'une animation convertie reste animée, avec le même rythme et la même répétition : un
 * encodage réussi qui aurait aplati l'animation ou modifié son rythme est refusé.
 * L'encodeur WebP fusionne les images consécutives identiques en additionnant leurs durées : on
 * n'exige donc pas le même nombre d'images, mais une durée totale identique et des images qui
 * commencent toutes à un instant de l'animation d'origine. Le rendu affiché est alors identique.
 */
export async function verifyAnimation(output: Buffer, expected: AnimationInfo) {
  const metadata = await sharp(output).metadata().catch(() => undefined);
  const delay = metadata?.delay ?? [];
  const expectedStarts = new Set(startTimes(expected.delay));
  const preserved = (metadata?.pages ?? 1) > 1 && delay.length === metadata?.pages &&
    metadata?.loop === expected.loop &&
    sum(delay) === sum(expected.delay) &&
    startTimes(delay).every(start => expectedStarts.has(start));
  if (!preserved) throw imageRejections.processing();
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

/**
 * Un seul envoi d'image traité à la fois, médiathèque et avatars confondus. Pic mémoire mesuré pour
 * un traitement : 0,4 Gio (JPEG 48 Mpx), 0,55 Gio (WebP animé, 100 Mpx cumulés) et jusqu'à 1,6 Gio
 * (AVIF 48 Mpx avec transparence converti en WebP). Deux traitements simultanés doubleraient ce pic.
 */
const maxConcurrentImageUploads = 1;
let activeImageUploads = 0;

/**
 * Limite les envois d'images traités simultanément. L'intercepteur est placé avant celui de Multer :
 * le compteur couvre donc la réception du fichier en mémoire, son décodage et son réencodage.
 * Au-delà, la requête est refusée immédiatement plutôt que mise en file d'attente.
 */
@Injectable()
export class ImageUploadLimit implements NestInterceptor {
  intercept(_context: ExecutionContext, next: CallHandler) {
    return defer(() => {
      if (activeImageUploads >= maxConcurrentImageUploads) throw imageRejections.busy();
      activeImageUploads++;
      return defer(() => next.handle()).pipe(finalize(() => { activeImageUploads--; }));
    });
  }
}
