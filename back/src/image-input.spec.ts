import { HttpStatus } from '@nestjs/common';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { ImageRejectedError, openImageInput, processImage } from './image-input.js';

const png = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#244d3b' } }).png({ compressionLevel: 9 }).toBuffer();

async function rejection(input: Promise<unknown>) {
  const error = await input.then(() => undefined, (reason: unknown) => reason);
  expect(error).toBeInstanceOf(ImageRejectedError);
  return error as ImageRejectedError;
}

describe('Contrôle des images importées (AN-07)', () => {
  it('distingue fichier vide, format refusé et fichier endommagé', async () => {
    const empty = await rejection(openImageInput(Buffer.alloc(0), 24_000_000));
    expect(empty.getStatus()).toBe(HttpStatus.BAD_REQUEST);
    const format = await rejection(openImageInput(Buffer.from('GIF89a……'), 24_000_000));
    expect(format.getStatus()).toBe(HttpStatus.UNSUPPORTED_MEDIA_TYPE);
    expect(format.message).toContain('JPEG, PNG ou WebP');
    // Signature PNG valide suivie de données incohérentes.
    const truncated = (await png(40, 40)).subarray(0, 40);
    const corrupted = await rejection(openImageInput(truncated, 24_000_000));
    expect(corrupted.getStatus()).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
    expect(corrupted.message).toMatch(/endommagé/);
  });

  it('refuse un nombre de pixels excessif avec les dimensions réelles et la limite configurée', async () => {
    const error = await rejection(openImageInput(await png(5000, 5000), 24_000_000));
    expect(error.getStatus()).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
    expect(error.message).toContain('5000 × 5000 pixels');
    expect(error.message).toContain('25 millions de pixels');
    expect(error.message).toContain('24 millions de pixels (par exemple 6000 × 4000 pixels)');
    expect(error.message).not.toMatch(/format/i);
    expect(error.message).not.toMatch(/\/app|storage|sharp|Error/);
  });

  it('accepte une image conforme et garde la limite active au décodage', async () => {
    const { format, image } = await openImageInput(await png(64, 48), 24_000_000);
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
