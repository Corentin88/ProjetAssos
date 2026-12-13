import { join } from 'node:path';

/**
 * Définition unique des zones de stockage des fichiers.
 *
 * En base, `media.path` contient une clé « zone/nom » (par exemple `content/<uuid>.png`), jamais un chemin
 * disque. La clé est convertie en chemin uniquement ici : un nom qui ne respecte pas le motif de sa zone
 * est refusé, ce qui interdit toute traversée de répertoire (`../`) depuis une valeur stockée.
 *
 * Toute évolution (nouvelle zone, nouveau format) se fait ici ; le contrôle au démarrage et la commande
 * de concordance `media-reconcile` lisent la même liste. Les motifs reprennent exactement ceux des
 * fichiers déjà stockés : les modifier peut rendre des médias existants illisibles.
 */
export type StorageArea = 'content' | 'trails' | 'documents' | 'avatars';

export type StorageZone = { prefix: StorageArea; directory: string; filename: RegExp };

/** Racine du volume monté sur /app/storage en production. */
export const storageRoot = 'storage';

const contentDirectory = join(storageRoot, 'content-images');
/** Déclinaisons publiques des images (fichiers dérivés, régénérables) : jamais servies directement. */
const variantsDirectory = join(storageRoot, 'content-variants');
const trailsDirectory = join(storageRoot, 'trails');

/** Images, PDF et aperçus PNG des PDF. */
const contentFilename = /^[a-f0-9-]{36}\.(?:jpeg|png|webp|pdf)$/i;
/** Fichiers GPX déposés, toujours servis ou relus tels quels. */
const trailsFilename = /^[a-f0-9-]{36}\.gpx$/i;
const documents = { prefix: 'documents', directory: join(storageRoot, 'documents'),
  filename: /^[a-f0-9-]{36}\.(?:docx|xlsx|pptx|odt|ods|odp|txt|csv|rtf|pdf)$/i } satisfies StorageZone;
/** Avatars personnels, toujours réencodés en WebP. */
const avatarsFilename = /^[a-f0-9-]{36}\.webp$/;

/**
 * Zones dans l'ordre de contrôle. Le répertoire des avatars est configurable (AVATAR_DIRECTORY),
 * d'où le paramètre ; les deux autres sont relatifs au répertoire de travail de l'API.
 */
export function storageZones(avatarDirectory: string): StorageZone[] {
  return [
    { prefix: 'content', directory: contentDirectory, filename: contentFilename },
    { prefix: 'trails', directory: trailsDirectory, filename: trailsFilename },
    { prefix: 'avatars', directory: avatarDirectory, filename: avatarsFilename },
    documents,
  ];
}

/** Répertoires vérifiés au démarrage (aucun ne doit être un lien symbolique). */
export function storageDirectories(avatarDirectory: string) {
  return [storageRoot, ...storageZones(avatarDirectory).map(zone => zone.directory), variantsDirectory];
}

/**
 * Nom de fichier d'une clé stockée, ou `undefined` si la clé n'appartient pas à la zone ou ne respecte
 * pas son motif. Chaque appelant décide de l'erreur à renvoyer (404, avatar indisponible…).
 */
export function storedFilename(zone: Pick<StorageZone, 'prefix' | 'filename'>, key: string) {
  const prefix = `${zone.prefix}/`;
  if (!key.startsWith(prefix)) return undefined;
  const filename = key.slice(prefix.length);
  return zone.filename.test(filename) ? filename : undefined;
}

/** Chemin disque d'une clé de la zone `content` ou `trails`, ou `undefined` si la clé est invalide. */
export function storedFilePath(area: Exclude<StorageArea, 'avatars'>, key: string) {
  const zone = area === 'content'
    ? { prefix: area, directory: contentDirectory, filename: contentFilename }
    : area === 'trails' ? { prefix: area, directory: trailsDirectory, filename: trailsFilename } : documents;
  const filename = storedFilename(zone, key);
  return filename && join(zone.directory, filename);
}

export const contentStorageDirectory = contentDirectory;
export const variantStorageDirectory = variantsDirectory;
export const trailsStorageDirectory = trailsDirectory;
export const documentStorageDirectory = documents.directory;
export const avatarFilename = avatarsFilename;
