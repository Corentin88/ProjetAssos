import { open } from 'node:fs/promises';
import { storedFilePath } from '../storage-paths.js';

// Chemin → animé ou non. Un chemin désigne un contenu immuable : un remplacement crée un nouveau fichier.
const known = new Map<string, boolean>();

/**
 * Repère les WebP animés de la médiathèque à partir de l'en-tête du fichier : bloc `VP8X` et
 * indicateur d'animation (bit 0x02 de l'octet 20). Seuls 21 octets sont lus, une fois par fichier :
 * l'information n'est pas stockée en base, ce qui évite toute migration.
 */
export async function animatedImagePaths(items: { type: string; format: string; path: string }[]) {
  const animated = new Set<string>();
  await Promise.all(items.filter(item => item.type === 'IMAGE' && item.format === 'WEBP').map(async ({ path }) => {
    let value = known.get(path);
    if (value === undefined) {
      const file = storedFilePath('content', path);
      const handle = file ? await open(file).catch(() => undefined) : undefined;
      if (!handle) return;
      try {
        const header = Buffer.alloc(21);
        const { bytesRead } = await handle.read(header, 0, 21, 0);
        value = bytesRead === 21 && isAnimatedWebpHeader(header);
      } finally {
        await handle.close();
      }
      known.set(path, value);
    }
    if (value) animated.add(path);
  }));
  return animated;
}

/** En-tête WebP étendu (`VP8X`) dont l'indicateur d'animation est levé. */
export function isAnimatedWebpHeader(header: Buffer) {
  return header.length >= 21 && header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 16) === 'WEBPVP8X' &&
    (header[20] & 0x02) !== 0;
}

/** Oubli d'un fichier supprimé. */
export function forgetAnimatedImage(path: string) {
  known.delete(path);
}
