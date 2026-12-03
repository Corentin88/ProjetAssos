import { open } from 'node:fs/promises';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { animatedImagePaths, forgetAnimatedImage } from './animated-image.js';

vi.mock('node:fs/promises', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs/promises')>()),
  open: vi.fn(),
}));

const uuid = (value: number) => `00000000-0000-4000-a000-${String(value).padStart(12, '0')}`;

async function webp(animated: boolean) {
  const frames = await Promise.all(['#fff', '#000'].map(background =>
    sharp({ create: { width: 4, height: 4, channels: 4, background } }).raw().toBuffer()));
  return animated
    ? sharp(Buffer.concat(frames), { raw: { width: 4, height: 8, channels: 4, pageHeight: 4 } }).webp({ delay: [100, 100] }).toBuffer()
    : sharp(frames[0], { raw: { width: 4, height: 4, channels: 4 } }).webp().toBuffer();
}

describe('Indicateur des images animées', () => {
  it('lit l’en-tête une seule fois par fichier et ignore les autres formats', async () => {
    const files = new Map([[`content/${uuid(1)}.webp`, await webp(true)], [`content/${uuid(2)}.webp`, await webp(false)]]);
    vi.mocked(open).mockImplementation((async (path: string) => {
      const data = [...files].find(([key]) => path.replaceAll('\\', '/').endsWith(key.slice('content/'.length)))![1];
      return {
        read: async (buffer: Buffer, offset: number, length: number) => ({ bytesRead: data.copy(buffer, offset, 0, length) }),
        close: async () => undefined,
      };
    }) as unknown as typeof open);
    const items = [
      { type: 'IMAGE', format: 'WEBP', path: `content/${uuid(1)}.webp` },
      { type: 'IMAGE', format: 'WEBP', path: `content/${uuid(2)}.webp` },
      { type: 'IMAGE', format: 'PNG', path: `content/${uuid(3)}.png` },
      { type: 'PDF', format: 'PDF', path: `content/${uuid(4)}.pdf` },
    ];
    expect([...await animatedImagePaths(items)]).toEqual([`content/${uuid(1)}.webp`]);
    expect(open).toHaveBeenCalledTimes(2);
    // Résultat mémorisé : un second affichage ne relit aucun fichier.
    expect([...await animatedImagePaths(items)]).toEqual([`content/${uuid(1)}.webp`]);
    expect(open).toHaveBeenCalledTimes(2);
    // Après suppression du fichier, l'en-tête serait relu.
    forgetAnimatedImage(`content/${uuid(1)}.webp`);
    await animatedImagePaths(items);
    expect(open).toHaveBeenCalledTimes(3);
  });
});
