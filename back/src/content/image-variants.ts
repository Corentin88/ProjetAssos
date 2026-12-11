import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rename, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import sharp from 'sharp';
import { imageLimits } from '../image-input.js';
import { openStoredFile, readStoredFile, writeStoredFileDurably } from '../stored-file.js';
import { storedFilePath, variantStorageDirectory } from '../storage-paths.js';

/**
 * Déclinaisons WebP publiques des images de la médiathèque (360, 768 et 1200 px).
 *
 * - Les originaux ne sont jamais modifiés : une déclinaison est un fichier dérivé, rangé à part
 *   (`storage/content-variants`), jamais exposé directement et jamais enregistré comme média.
 * - Trois largeurs seulement, choisies d'après les tailles d'affichage réelles : 360 px (vignettes,
 *   pictogrammes, cartes sur petit écran), 768 px (cartes, couverture et images d'article sur mobile),
 *   1 200 px (images d'article et carrousels sur ordinateur). Aucune autre valeur n'est acceptée.
 * - Jamais d'agrandissement : une image plus étroite que la largeur demandée est seulement réencodée
 *   en WebP à sa propre largeur (rangée sous la plus petite largeur prévue qui la contient), et ce
 *   réencodage n'est conservé que s'il allège nettement l'original ; sinon l'original est servi.
 * - Génération à la première demande puis conservation sur disque : rien n'est régénéré au démarrage.
 *
 * Le nom du fichier reprend l'identifiant du fichier source (`content/<uuid>.<ext>`), immuable :
 * un remplacement crée un nouveau fichier source, donc de nouvelles déclinaisons.
 */
export const variantWidths = [360, 768, 1200] as const;
export type VariantWidth = (typeof variantWidths)[number];

export function isVariantWidth(value: number): value is VariantWidth {
  return (variantWidths as readonly number[]).includes(value);
}

const variantsDirectory = variantStorageDirectory;
/** Fichiers de déclinaison valides ; tout autre nom est ignoré par les commandes de maintenance. */
export const variantFilenamePattern = /^([a-f0-9-]{36})-(360|768|1200)\.webp$/;
const sourcePattern = /^content\/([a-f0-9-]{36})\.(?:jpeg|png|webp)$/i;

/** Nom du fichier d'une déclinaison, ou `undefined` si la clé ne désigne pas une image de contenu. */
export function variantFilename(path: string, width: VariantWidth) {
  const match = sourcePattern.exec(path);
  return match ? `${match[1].toLowerCase()}-${width}.webp` : undefined;
}

/**
 * Réglages WebP : qualité 78 pour les photographies (JPEG), 88 pour les sources sans perte (PNG,
 * WebP), plus sensibles aux artefacts (texte, aplats, aperçus de PDF). La transparence est conservée.
 */
const quality = (format: string) => (format === 'JPEG' ? 78 : 88);

const logger = new Logger('ImageVariants');

// ─── Dimensions ──────────────────────────────────────────────────────────────

export type ImageSize = { width: number; height: number };

/**
 * Dimensions affichées des images, lues dans l'en-tête des fichiers et conservées en mémoire par clé
 * de fichier (immuable). Aucune colonne n'est ajoutée : le modèle `media` n'en possède pas, et l'en-tête
 * reste la source exacte, y compris pour les médias existants, sans traitement de rattrapage en base.
 * L'orientation EXIF éventuelle est appliquée (largeur et hauteur échangées), comme à l'affichage.
 */
const knownSizes = new Map<string, ImageSize | null>();
const maxKnownSizes = 20_000;
/** Assez pour atteindre l'en-tête d'un JPEG précédé de métadonnées volumineuses (EXIF, ICC). */
const headerBytes = 512 * 1024;

async function readSize(path: string): Promise<ImageSize | null> {
  const file = storedFilePath('content', path);
  if (!file) return null;
  const metadataOf = (data: Buffer) => sharp(data, { limitInputPixels: false }).metadata();
  try {
    // Lecture partielle, sans suivre de lien : l'en-tête suffit dans presque tous les cas.
    const { file: handle, size } = await openStoredFile(file);
    let metadata;
    try {
      const header = Buffer.alloc(Math.min(size, headerBytes));
      const { bytesRead } = await handle.read(header, 0, header.length, 0);
      metadata = await metadataOf(header.subarray(0, bytesRead)).catch(() => undefined);
    } finally {
      await handle.close().catch(() => {});
    }
    metadata ??= await metadataOf(await readStoredFile(file));
    const width = metadata.autoOrient?.width ?? metadata.width;
    const height = metadata.autoOrient?.height ?? metadata.height;
    return width && height ? { width, height } : null;
  } catch {
    return null;
  }
}

function remember(path: string, size: ImageSize | null) {
  knownSizes.set(path, size);
  // Mémoire bornée : les entrées les plus anciennes sont oubliées (elles seront relues au besoin).
  if (knownSizes.size > maxKnownSizes) knownSizes.delete(knownSizes.keys().next().value!);
}

/** Dimensions des images de contenu, par clé de fichier ; une image illisible est absente du résultat. */
export async function imageSizes(items: { type: string; path: string }[]) {
  const sizes = new Map<string, ImageSize>();
  await Promise.all(items.filter(item => item.type === 'IMAGE').map(async ({ path }) => {
    let size = knownSizes.get(path);
    if (size === undefined) {
      size = await readSize(path);
      remember(path, size);
    }
    if (size) sizes.set(path, size);
  }));
  return sizes;
}

/** Dimensions d'une image qui vient d'être enregistrée : connues dès l'import, sans relecture. */
export async function rememberImageSize(path: string, data: Buffer) {
  const metadata = await sharp(data, { limitInputPixels: false }).metadata().catch(() => undefined);
  const width = metadata?.autoOrient?.width ?? metadata?.width;
  const height = metadata?.autoOrient?.height ?? metadata?.height;
  if (!width || !height) return undefined;
  remember(path, { width, height });
  return { width, height };
}

// ─── Génération ──────────────────────────────────────────────────────────────

/**
 * Conversions bornées : deux à la fois (environ 10 à 30 Mo chacune pour une photo de 2 048 px),
 * seize en attente au plus. Au-delà, la demande reçoit l'original : une rafale de visites ne peut
 * ni saturer le processeur ni accumuler une file sans fin.
 */
const maxConversions = 2;
const maxWaiting = 16;
let running = 0;
const waiting: (() => void)[] = [];

/** Une seule tâche par fichier de déclinaison : des demandes simultanées partagent la même conversion. */
const pending = new Map<string, Promise<Buffer | undefined>>();
/**
 * Déclinaisons pour lesquelles l'original est servi sans nouvel essai : conversion impossible (fichier
 * source incohérent) ou réencodage à la même largeur qui n'allège pas assez l'original.
 */
const originalPreferred = new Set<string>();
const maxOriginalPreferred = 5_000;

function preferOriginal(name: string) {
  originalPreferred.add(name);
  if (originalPreferred.size > maxOriginalPreferred) originalPreferred.delete(originalPreferred.values().next().value!);
}

/** Vrai si l'original doit être servi pour cette déclinaison (connu sans conversion). */
export function prefersOriginal(path: string, width: VariantWidth) {
  const name = variantFilename(path, width);
  return !name || originalPreferred.has(name);
}

/**
 * Largeur de déclinaison à produire pour une demande : la largeur demandée si l'original est plus
 * large, sinon la plus petite largeur prévue qui contient l'original (réencodage sans agrandissement).
 */
export function variantTarget(width: VariantWidth, originalWidth: number): VariantWidth {
  return originalWidth > width ? width : variantWidths.find(candidate => candidate >= originalWidth) ?? width;
}

async function acquire() {
  if (running < maxConversions) {
    running++;
    return true;
  }
  if (waiting.length >= maxWaiting) return false;
  // La place est transmise directement par `release` : le compteur ne change pas.
  await new Promise<void>(resolve => waiting.push(resolve));
  return true;
}

function release() {
  const next = waiting.shift();
  if (next) next();
  else running--;
}

/** Écriture atomique : fichier temporaire complet puis renommage, jamais de fichier partiel servi. */
async function store(target: string, data: Buffer) {
  await mkdir(variantsDirectory, { recursive: true, mode: 0o700 });
  const temporary = join(variantsDirectory, `.${randomUUID()}.tmp`);
  await writeStoredFileDurably(temporary, data);
  try {
    await rename(temporary, target);
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

async function convert(path: string, format: string, width: VariantWidth, name: string, maxBytes: number) {
  const source = storedFilePath('content', path);
  if (!source || !(await acquire())) return undefined;
  try {
    const original = await readStoredFile(source);
    let data: Buffer;
    try {
      // Mêmes limites de décodage que l'import ; `withoutEnlargement` interdit tout agrandissement.
      data = await sharp(original, { limitInputPixels: imageLimits.library.maxPixels })
        .autoOrient()
        .resize({ width, withoutEnlargement: true })
        .webp({ quality: quality(format), effort: 4 })
        .toBuffer();
    } catch {
      preferOriginal(name);
      logger.warn('Déclinaison impossible : l’original est servi.');
      return undefined;
    }
    // Réencodage qui n'allège pas assez l'original : rien n'est conservé, l'original reste servi.
    if (data.length > maxBytes) {
      preferOriginal(name);
      return undefined;
    }
    // Un échec d'écriture (disque plein) n'empêche pas de servir la déclinaison calculée.
    await store(join(variantsDirectory, name), data).catch(() => logger.warn('Déclinaison non conservée sur disque.'));
    return data;
  } catch {
    // Original illisible : la route de l'original répondra elle-même 404.
    return undefined;
  } finally {
    release();
  }
}

/**
 * Déclinaison d'une image, lue sur disque ou générée puis conservée. `undefined` : l'original doit
 * être servi (conversion impossible, résultat plus lourd que `maxBytes`, file pleine). L'appelant a
 * déjà vérifié la visibilité du média et choisi `width` avec `variantTarget`.
 */
export function imageVariant(path: string, format: string, width: VariantWidth, maxBytes = Infinity): Promise<Buffer | undefined> {
  const name = variantFilename(path, width);
  if (!name) return Promise.resolve(undefined);
  const current = pending.get(name);
  if (current) return current;
  const task = (async () => {
    // Lecture sans suivre de lien symbolique, comme pour les originaux.
    const existing = await readStoredFile(join(variantsDirectory, name)).catch(() => undefined);
    if (existing) return existing;
    if (originalPreferred.has(name)) return undefined;
    return convert(path, format, width, name, maxBytes);
  })().finally(() => pending.delete(name));
  pending.set(name, task);
  return task;
}

/**
 * Suppression des déclinaisons d'un fichier source supprimé ou remplacé. Une conversion en cours pour
 * ce fichier est attendue d'abord, pour qu'elle ne recrée pas un fichier après le nettoyage.
 */
export async function removeImageVariants(path: string) {
  knownSizes.delete(path);
  for (const width of variantWidths) {
    const name = variantFilename(path, width);
    if (!name) return;
    await pending.get(name)?.catch(() => undefined);
    originalPreferred.delete(name);
    try {
      await unlink(join(variantsDirectory, name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') logger.warn('Une déclinaison doit être purgée.');
    }
  }
}

// ─── Maintenance ─────────────────────────────────────────────────────────────

export type VariantInventory = {
  /** Déclinaisons d'un fichier source encore référencé. */
  used: { count: number; sizeBytes: number };
  /** Déclinaisons dont le fichier source n'existe plus (suppression interrompue, ancienne version). */
  orphans: { name: string; sizeBytes: number }[];
  /** Fichiers temporaires de plus d'une heure (écriture interrompue). */
  staleTemporary: string[];
  /** Autres entrées, jamais touchées. */
  ignored: string[];
};

const temporaryPattern = /^\.[a-f0-9-]{36}\.tmp$/;
/** Délai de prudence : un fichier récent peut appartenir à une écriture ou un import en cours. */
const minOrphanAgeMs = 60 * 60 * 1000;

/**
 * Inventaire en lecture seule du répertoire des déclinaisons. Les fichiers sont listés AVANT la lecture
 * des références : une image publiée pendant l'analyse n'est jamais classée parmi les orphelins.
 */
export async function inventoryVariants(loadSourcePaths: () => Promise<Iterable<string>>, now = Date.now()): Promise<VariantInventory> {
  const inventory: VariantInventory = { used: { count: 0, sizeBytes: 0 }, orphans: [], staleTemporary: [], ignored: [] };
  const entries = await readdir(variantsDirectory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const files: { name: string; source?: string; sizeBytes: number; age: number }[] = [];
  for (const entry of entries) {
    const temporary = temporaryPattern.test(entry.name);
    const match = variantFilenamePattern.exec(entry.name);
    // `isFile()` d'une entrée de répertoire ne suit pas les liens symboliques.
    if (!entry.isFile() || (!match && !temporary)) {
      inventory.ignored.push(entry.name);
      continue;
    }
    const stats = await stat(join(variantsDirectory, entry.name)).catch(() => undefined);
    if (stats) files.push({ name: entry.name, source: match?.[1], sizeBytes: stats.size, age: now - stats.mtimeMs });
  }
  const sources = new Set<string>();
  for (const path of await loadSourcePaths()) {
    const match = sourcePattern.exec(path);
    if (match) sources.add(match[1].toLowerCase());
  }
  for (const file of files) {
    if (!file.source) {
      if (file.age > minOrphanAgeMs) inventory.staleTemporary.push(file.name);
    } else if (sources.has(file.source)) {
      inventory.used.count++;
      inventory.used.sizeBytes += file.sizeBytes;
    } else if (file.age > minOrphanAgeMs) inventory.orphans.push({ name: file.name, sizeBytes: file.sizeBytes });
  }
  return inventory;
}

/** Supprime uniquement des fichiers dérivés désignés par l'inventaire (jamais un original). */
export async function purgeVariants(names: string[]) {
  let removed = 0;
  for (const name of names) {
    if (!variantFilenamePattern.test(name) && !temporaryPattern.test(name)) continue;
    await unlink(join(variantsDirectory, name)).then(() => removed++, () => undefined);
  }
  return removed;
}
