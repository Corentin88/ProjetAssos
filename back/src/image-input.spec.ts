import { crc32 } from 'node:zlib';
import { HttpStatus } from '@nestjs/common';
import sharp from 'sharp';
import { lastValueFrom, Subject } from 'rxjs';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { isAnimatedWebpHeader } from './content/animated-image.js';
import { imageFormat } from './content/image-format.js';
import { ImageRejectedError, ImageUploadLimit, openImageInput, processImage, verifyAnimation } from './image-input.js';

const library = { maxPixels: 48_000_000, allowAnimation: true };
const avatar = { maxPixels: 16_000_000, allowAnimation: false };

const png = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#244d3b' } }).png({ compressionLevel: 9 }).toBuffer();

function chunk(type: string, data: Buffer) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/**
 * GIF construit octet par octet : chaque image annonce `width` × `height` pixels mais ne contient
 * qu'un code LZW minimal. Les métadonnées sont celles d'une grande animation alors que le fichier
 * pèse quelques octets : on teste ainsi les limites sans produire de fichier volumineux.
 */
function gif({ width = 1, height = 1, frames = 2, delayCs = 10, loop = 0 as number | undefined } = {}) {
  const word = (value: number) => [value & 255, value >> 8];
  const bytes = [...Buffer.from('GIF89a'), ...word(width), ...word(height), 0x80, 0, 0, 0, 0, 0, 255, 255, 255];
  if (loop !== undefined) bytes.push(0x21, 0xff, 0x0b, ...Buffer.from('NETSCAPE2.0'), 3, 1, ...word(loop), 0);
  for (let index = 0; index < frames; index++)
    bytes.push(0x21, 0xf9, 4, 0, ...word(delayCs), 0, 0, 0x2c, 0, 0, 0, 0, ...word(width), ...word(height), 0, 2, 2, 0x44, 1, 0);
  bytes.push(0x3b);
  return Buffer.from(bytes);
}

async function rejection(input: Promise<unknown>) {
  const error = await input.then(() => undefined, (reason: unknown) => reason);
  expect(error).toBeInstanceOf(ImageRejectedError);
  return error as ImageRejectedError;
}

/** Conteneur ISO BMFF minimal : boîte `ftyp` avec marque principale et marques compatibles. */
function ftyp(major: string, ...compatible: string[]) {
  const box = Buffer.alloc(16 + compatible.length * 4);
  box.writeUInt32BE(box.length, 0);
  box.write('ftyp', 4, 'ascii');
  box.write(major, 8, 'ascii');
  compatible.forEach((brand, index) => box.write(brand, 16 + index * 4, 'ascii'));
  return Buffer.concat([box, Buffer.alloc(32)]);
}

describe('Contrôle des images importées (AN-07)', () => {
  it('distingue fichier vide, format refusé et fichier endommagé', async () => {
    const empty = await rejection(openImageInput(Buffer.alloc(0), library));
    expect(empty.getStatus()).toBe(HttpStatus.BAD_REQUEST);
    const format = await rejection(openImageInput(Buffer.from('BM……'), library));
    expect(format.getStatus()).toBe(HttpStatus.UNSUPPORTED_MEDIA_TYPE);
    expect(format.message).toContain('JPEG, PNG, WebP, AVIF ou GIF');
    // Signature PNG valide suivie de données incohérentes.
    const truncated = (await png(40, 40)).subarray(0, 40);
    const corrupted = await rejection(openImageInput(truncated, library));
    expect(corrupted.getStatus()).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
    expect(corrupted.message).toMatch(/endommagé/);
  });

  it('refuse un nombre de pixels excessif avec les dimensions réelles et la limite configurée', async () => {
    const error = await rejection(openImageInput(await png(5000, 5000), avatar));
    expect(error.getStatus()).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
    expect(error.message).toContain('5000 × 5000 pixels');
    expect(error.message).toContain('25 millions de pixels');
    expect(error.message).toContain('16 millions de pixels (par exemple 4000 × 4000 pixels)');
    expect(error.message).not.toMatch(/format/i);
    expect(error.message).not.toMatch(/\/app|storage|sharp|Error/);
  });

  it('applique la limite de 48 millions de pixels à la frontière exacte', async () => {
    // En-têtes GIF fixes : seules les métadonnées sont lues, aucun pixel n'est décodé.
    await expect(openImageInput(gif({ width: 8000, height: 6000, frames: 1 }), library)).resolves.toMatchObject({ format: 'gif', animation: undefined });
    const error = await rejection(openImageInput(gif({ width: 8001, height: 6000, frames: 1 }), library));
    expect(error.message).toContain('48 millions de pixels (par exemple 8000 × 6000 pixels)');
  });

  it('accepte une image conforme et garde la limite active au décodage', async () => {
    const { format, image } = await openImageInput(await png(64, 48), library);
    expect(format).toBe('png');
    const output = await processImage(() => image.webp().toBuffer());
    expect((await sharp(output).metadata()).width).toBe(64);
  });

  it('signale un décodage impossible comme un fichier endommagé, sans détail interne', async () => {
    const error = await rejection(processImage(() => Promise.reject(new Error('Input buffer has corrupt header: /app/storage'))));
    expect(error.message).not.toContain('/app');
    expect(error.getStatus()).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
  });
});

describe('Détection des formats d’image (IMG-01 à IMG-03)', () => {
  it('reconnaît les formats acceptés par leur contenu réel', async () => {
    const base = sharp({ create: { width: 8, height: 8, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 0.5 } } });
    expect(imageFormat(await base.clone().jpeg().toBuffer())).toBe('jpeg');
    expect(imageFormat(await base.clone().png().toBuffer())).toBe('png');
    expect(imageFormat(await base.clone().webp().toBuffer())).toBe('webp');
    expect(imageFormat(await base.clone().gif().toBuffer())).toBe('gif');
    expect(imageFormat(await base.clone().avif().toBuffer())).toBe('avif');
  });

  it('distingue AVIF, HEIC/HEIF et les autres conteneurs ISO BMFF', () => {
    expect(imageFormat(ftyp('avif', 'mif1', 'miaf'))).toBe('avif');
    expect(imageFormat(ftyp('heic', 'mif1', 'heic'))).toBe('heic');
    expect(imageFormat(ftyp('mif1', 'heic'))).toBe('heic');
    // HEIF générique sans marque AVIF : refusé comme HEIF non pris en charge.
    expect(imageFormat(ftyp('mif1', 'miaf'))).toBe('heic');
    // AVIF animé (séquence) et AVIF déclarant aussi une marque HEVC.
    expect(imageFormat(ftyp('avis', 'avif', 'msf1'))).toBe('unsupported-animation');
    expect(imageFormat(ftyp('avif', 'heic'))).toBe('heic');
    // Vidéo MP4 ou MOV : jamais une image AVIF.
    expect(imageFormat(ftyp('isom', 'iso2', 'mp41'))).toBeUndefined();
    expect(imageFormat(ftyp('qt  '))).toBeUndefined();
    // Boîte tronquée ou de taille incohérente.
    const broken = ftyp('avif', 'mif1');
    broken.writeUInt32BE(9999, 0);
    expect(imageFormat(broken)).toBeUndefined();
  });

  it('repère un PNG animé par son bloc acTL', async () => {
    const still = await png(4, 4);
    const ihdrEnd = 8 + 25;
    const animated = Buffer.concat([still.subarray(0, ihdrEnd), chunk('acTL', Buffer.alloc(8)), still.subarray(ihdrEnd)]);
    expect(imageFormat(still)).toBe('png');
    expect(imageFormat(animated)).toBe('unsupported-animation');
  });

  it('refuse les formats exclus, avec un message dédié pour HEIC et les animations non prises en charge', async () => {
    const heic = await rejection(openImageInput(ftyp('heic', 'mif1', 'heic'), library));
    expect(heic.message).toBe('Ce format d’image n’est pas pris en charge. Convertissez votre photographie en JPEG ou PNG avant de l’importer.');
    expect((await rejection(openImageInput(ftyp('avis', 'avif'), library))).message).toMatch(/PNG et AVIF animés/);
    expect((await rejection(openImageInput(ftyp('avis', 'avif'), avatar))).message).toMatch(/images fixes/);
    const tiff = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#fff' } }).tiff().toBuffer();
    const excluded = [
      tiff,
      Buffer.concat([Buffer.from('BM'), Buffer.alloc(60)]),
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>'),
      Buffer.from([0, 0, 1, 0, 1, 0, 16, 16, 0, 0, 1, 0, 32, 0]),
    ];
    for (const input of excluded)
      expect((await rejection(openImageInput(input, library))).getStatus()).toBe(HttpStatus.UNSUPPORTED_MEDIA_TYPE);
  });

  it('refuse un fichier dont l’en-tête annonce un format que Sharp ne retrouve pas', async () => {
    // Signature GIF suivie d'un contenu PNG : falsification ou fichier incohérent.
    const forged = Buffer.concat([Buffer.from('GIF89a'), await png(4, 4)]);
    expect((await rejection(openImageInput(forged, library))).getStatus()).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
    // Signature AVIF sans contenu décodable.
    expect((await rejection(openImageInput(ftyp('avif', 'mif1'), library))).getStatus()).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
  });
});

describe('Limites des animations (IMG-03)', () => {
  it('accepte une animation aux frontières exactes et refuse au-delà', async () => {
    await expect(openImageInput(gif({ frames: 200 }), library)).resolves.toMatchObject({ animation: { frames: 200 } });
    expect((await rejection(openImageInput(gif({ frames: 201 }), library))).message).toContain('201 images');

    // 2 images de 10 000 × 5 000 pixels = 100 millions de pixels cumulés.
    await expect(openImageInput(gif({ width: 10_000, height: 5_000 }), { ...library, maxPixels: 50_000_000 }))
      .resolves.toMatchObject({ animation: { frames: 2 } });
    const budget = await rejection(openImageInput(gif({ width: 10_000, height: 5_001 }), { ...library, maxPixels: 50_100_000 }));
    expect(budget.message).toContain('100 millions de pixels cumulés');
    expect(budget.message).toContain('2 images de 10000 × 5001 pixels');

    // Délais GIF en centièmes de seconde : 2 × 30 s = 60 s.
    await expect(openImageInput(gif({ delayCs: 3000 }), library)).resolves.toMatchObject({ animation: { delay: [30_000, 30_000] } });
    expect((await rejection(openImageInput(gif({ delayCs: 3001 }), library))).message).toContain('60,02 secondes');
  });

  it('applique la limite de pixels par image avant le budget cumulé', async () => {
    const error = await rejection(openImageInput(gif({ width: 8001, height: 6000 }), library));
    expect(error.message).toContain('8001 × 6000 pixels');
  });

  it('applique aux délais très courts la durée réellement jouée par les navigateurs', async () => {
    const { animation } = await openImageInput(gif({ delayCs: 0, frames: 3 }), library);
    expect(animation?.delay).toEqual([100, 100, 100]);
  });

  it('refuse toute animation pour un avatar, sans l’aplatir', async () => {
    const error = await rejection(openImageInput(gif({ frames: 2 }), avatar));
    expect(error.message).toMatch(/photos de profil doivent être des images fixes/);
    const frames = await Promise.all([0, 1].map(index =>
      sharp({ create: { width: 4, height: 4, channels: 4, background: { r: index * 200, g: 0, b: 0, alpha: 1 } } }).raw().toBuffer()));
    const webp = await sharp(Buffer.concat(frames), { raw: { width: 4, height: 8, channels: 4, pageHeight: 4 } })
      .webp({ delay: [100, 100] }).toBuffer();
    expect((await rejection(openImageInput(webp, avatar))).message).toMatch(/images fixes/);
  });

  it('vérifie après conversion le nombre d’images, les délais et la répétition', async () => {
    const frames = await Promise.all([0, 1, 2].map(index =>
      sharp({ create: { width: 6, height: 4, channels: 4, background: { r: index * 100, g: 50, b: 0, alpha: 1 } } }).raw().toBuffer()));
    const input = await sharp(Buffer.concat(frames), { raw: { width: 6, height: 12, channels: 4, pageHeight: 4 } })
      .gif({ delay: [200, 200, 200], loop: 3 }).toBuffer();
    const { animation, image } = await openImageInput(input, library);
    expect(animation).toEqual({ frames: 3, delay: [200, 200, 200], loop: 3 });
    const output = await image.webp({ quality: 80, delay: animation!.delay, loop: animation!.loop }).toBuffer();
    await expect(verifyAnimation(output, animation!)).resolves.toBeUndefined();
    // Une animation aplatie ou au rythme modifié est refusée.
    const flattened = await sharp(input).webp().toBuffer();
    expect((await rejection(verifyAnimation(flattened, animation!))).message).toMatch(/conversion/);
    const faster = await sharp(input, { animated: true }).webp({ delay: [100, 100, 100], loop: 3 }).toBuffer();
    await rejection(verifyAnimation(faster, animation!));
    const shifted = await sharp(input, { animated: true }).webp({ delay: [100, 300, 200], loop: 3 }).toBuffer();
    await rejection(verifyAnimation(shifted, animation!));
    const otherLoop = await sharp(input, { animated: true }).webp({ delay: [200, 200, 200], loop: 0 }).toBuffer();
    await rejection(verifyAnimation(otherLoop, animation!));
  });

  it('accepte la fusion d’images consécutives identiques par l’encodeur WebP, au même rythme', async () => {
    const frame = (red: number) => sharp({ create: { width: 6, height: 4, channels: 4, background: { r: red, g: 0, b: 0, alpha: 1 } } }).raw().toBuffer();
    const input = await sharp(Buffer.concat([await frame(0), await frame(0), await frame(200)]), { raw: { width: 6, height: 12, channels: 4, pageHeight: 4 } })
      .gif({ delay: [100, 100, 100], loop: 0 }).toBuffer();
    const { animation, image } = await openImageInput(input, library);
    const output = await image.webp({ quality: 80, delay: animation!.delay, loop: animation!.loop }).toBuffer();
    // Les deux premières images, identiques, n'en forment plus qu'une de 200 ms.
    expect((await sharp(output).metadata()).delay).toEqual([200, 100]);
    await expect(verifyAnimation(output, animation!)).resolves.toBeUndefined();
  });
});

describe('Ressources et affichage des images animées (IMG-07, IMG-09)', () => {
  it('limite à un seul les envois d’images traités simultanément, réception comprise', async () => {
    const limit = new ImageUploadLimit();
    const context = {} as ExecutionContext;
    const pending = new Subject<string>();
    const first = lastValueFrom(limit.intercept(context, { handle: () => pending } as CallHandler));
    const second = await lastValueFrom(limit.intercept(context, { handle: () => pending } as CallHandler)).catch((error: unknown) => error);
    expect(second).toBeInstanceOf(ImageRejectedError);
    expect((second as ImageRejectedError).getStatus()).toBe(HttpStatus.SERVICE_UNAVAILABLE);
    pending.next('ok');
    pending.complete();
    await expect(first).resolves.toBe('ok');
    // La place est libérée à la fin du traitement, y compris en cas d'erreur.
    const done = new Subject<string>();
    const third = lastValueFrom(new ImageUploadLimit().intercept(context, { handle: () => done } as CallHandler));
    done.error(new Error('échec'));
    await expect(third).rejects.toThrow('échec');
    const again = new Subject<string>();
    const fourth = lastValueFrom(limit.intercept(context, { handle: () => again } as CallHandler));
    again.next('libre');
    again.complete();
    await expect(fourth).resolves.toBe('libre');
  });

  it('repère un WebP animé à son seul en-tête', async () => {
    const frame = await sharp({ create: { width: 4, height: 4, channels: 4, background: '#fff' } }).raw().toBuffer();
    const other = await sharp({ create: { width: 4, height: 4, channels: 4, background: '#000' } }).raw().toBuffer();
    const animated = await sharp(Buffer.concat([frame, other]), { raw: { width: 4, height: 8, channels: 4, pageHeight: 4 } })
      .webp({ delay: [100, 100] }).toBuffer();
    const still = await sharp(frame, { raw: { width: 4, height: 4, channels: 4 } }).webp().toBuffer();
    const transparent = await sharp({ create: { width: 4, height: 4, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).webp().toBuffer();
    expect(isAnimatedWebpHeader(animated.subarray(0, 21))).toBe(true);
    expect(isAnimatedWebpHeader(still.subarray(0, 21))).toBe(false);
    // Bloc VP8X présent pour la transparence, sans indicateur d'animation.
    expect(isAnimatedWebpHeader(transparent.subarray(0, 21))).toBe(false);
  });
});

describe('Limite propre aux AVIF fixes (lot 3, ajustement)', () => {
  // Aplat de couleur à l'effort minimal : encodage rapide, seules les métadonnées sont lues ensuite.
  const avif = (width: number, height: number) =>
    sharp({ create: { width, height, channels: 4, background: { r: 10, g: 80, b: 40, alpha: 0.5 } } }).avif({ effort: 0 }).toBuffer();

  it('accepte un AVIF de 24 millions de pixels et refuse au-delà, avant le décodage', async () => {
    await expect(openImageInput(await avif(6000, 4000), library)).resolves.toMatchObject({ format: 'avif', animation: undefined });
    const error = await rejection(openImageInput(await avif(6001, 4000), library));
    expect(error.getStatus()).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
    expect(error.message).toBe(
      'Dimensions trop grandes pour une image AVIF : 6001 × 4000 pixels, soit 24 millions de pixels. ' +
      'Le maximum pour le format AVIF est de 24 millions de pixels (par exemple 6000 × 4000 pixels). ' +
      'Réduisez ses dimensions ou importez-la en JPEG, PNG ou WebP.');
  }, 60_000);

  it('garde 48 millions de pixels pour les autres formats fixes et 16 pour les avatars, AVIF compris', async () => {
    await expect(openImageInput(gif({ width: 8000, height: 6000, frames: 1 }), library)).resolves.toMatchObject({ format: 'gif' });
    const avatarAvif = await rejection(openImageInput(await avif(4001, 4000), avatar));
    expect(avatarAvif.message).toContain('Le maximum est de 16 millions de pixels');
    expect(avatarAvif.message).not.toContain('AVIF');
  }, 60_000);
});
