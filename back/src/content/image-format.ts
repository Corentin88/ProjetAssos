/**
 * Formats reconnus à partir des premiers octets du fichier, jamais à partir de l'extension ou du
 * type MIME envoyé par le navigateur.
 * - `heic` : HEIC ou HEIF générique, reconnu pour pouvoir le refuser avec un message adapté.
 * - `unsupported-animation` : AVIF animé ou PNG animé (APNG), refusés explicitement.
 */
export type DetectedImageFormat = 'jpeg' | 'png' | 'webp' | 'gif' | 'avif' | 'heic' | 'unsupported-animation';

export function imageFormat(buffer: Buffer): DetectedImageFormat | undefined {
  if (buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255)
    return 'jpeg';
  if (
    buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return isAnimatedPng(buffer) ? 'unsupported-animation' : 'png';
  if (
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  )
    return 'webp';
  const gif = buffer.toString('ascii', 0, 6);
  if (gif === 'GIF87a' || gif === 'GIF89a') return 'gif';
  return isoMediaFormat(buffer);
}

// Marques HEVC : la libvips fournie avec Sharp ne contient pas de décodeur HEVC.
const hevcBrands = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'hevm', 'hevs']);

/**
 * AVIF et HEIC partagent le conteneur ISO BMFF : une boîte `ftyp` en tête liste une marque
 * principale puis des marques compatibles. On ne retient AVIF que sur une marque `avif`
 * explicite, sans marque HEVC ni marque de séquence (`avis`, `msf1`), qui signalerait une animation.
 * Tout autre conteneur ISO BMFF (MP4, MOV, HEIF générique `mif1`…) n'est pas une image AVIF.
 */
function isoMediaFormat(buffer: Buffer): DetectedImageFormat | undefined {
  if (buffer.length < 16 || buffer.toString('ascii', 4, 8) !== 'ftyp') return undefined;
  const size = buffer.readUInt32BE(0);
  // Boîte tronquée, de taille étendue (1) ou incohérente : fichier refusé comme format inconnu.
  if (size < 16 || size > buffer.length || size > 4096 || size % 4 !== 0) return undefined;
  const brands = [buffer.toString('latin1', 8, 12)];
  for (let offset = 16; offset < size; offset += 4) brands.push(buffer.toString('latin1', offset, offset + 4));
  if (brands.some(brand => hevcBrands.has(brand))) return 'heic';
  if (brands.includes('avis') || brands.includes('msf1')) return brands.includes('avif') || brands.includes('avis') ? 'unsupported-animation' : 'heic';
  if (brands.includes('avif')) return 'avif';
  return brands.includes('mif1') ? 'heic' : undefined;
}

/** Un PNG animé (APNG) déclare un bloc `acTL` avant ses données d'image `IDAT`. */
function isAnimatedPng(buffer: Buffer) {
  let offset = 8;
  while (offset + 8 <= buffer.length) {
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    if (type === 'acTL') return true;
    if (type === 'IDAT') return false;
    // Bloc : longueur (4 octets), type (4), données, CRC (4).
    offset += 12 + buffer.readUInt32BE(offset);
  }
  return false;
}
