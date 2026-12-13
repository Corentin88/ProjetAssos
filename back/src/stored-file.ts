import { constants } from 'node:fs';
import { lstat, open, unlink } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { dirname } from 'node:path';

// Lecture sans suivre un lien symbolique final. O_NONBLOCK évite qu'une FIFO plantée dans un volume bloque l'API.
const readFlags =
  constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

export class StoredFileError extends Error {}

/**
 * Ouvre un fichier du stockage applicatif. Le type est contrôlé sur le descripteur déjà ouvert :
 * un remplacement entre vérification et lecture ne peut donc pas rediriger vers un autre fichier.
 */
export async function openStoredFile(path: string, maxBytes = Infinity) {
  let file: FileHandle;
  try {
    file = await open(path, readFlags);
  } catch {
    throw new StoredFileError('Fichier indisponible.');
  }
  try {
    const stats = await file.stat();
    if (!stats.isFile() || stats.size < 1 || stats.size > maxBytes)
      throw new StoredFileError('Fichier invalide.');
    return { file, size: stats.size };
  } catch (error) {
    await file.close().catch(() => {});
    throw error instanceof StoredFileError ? error : new StoredFileError('Fichier invalide.');
  }
}

export async function readStoredFile(path: string, maxBytes = Infinity) {
  const { file, size } = await openStoredFile(path, maxBytes);
  try {
    const data = await file.readFile();
    // Un fichier modifié pendant la lecture n'est pas servi partiellement.
    if (data.length !== size) throw new StoredFileError('Fichier modifié pendant la lecture.');
    return data;
  } finally {
    await file.close().catch(() => {});
  }
}

/**
 * Un répertoire de stockage remplacé par un lien symbolique (archive restaurée, volume altéré)
 * ferait sortir toutes les lectures du volume prévu. Contrôle unique au démarrage.
 */
export async function assertStorageDirectory(path: string) {
  const stats = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (stats && !stats.isDirectory())
    throw new Error(`Le stockage ${path} doit être un répertoire réel, pas un lien symbolique.`);
}

/**
 * Écrit un nouveau fichier de stockage de façon durable, AVANT toute référence SQL :
 * création exclusive (jamais d'écrasement ni de lien suivi), écriture complète, fsync du fichier,
 * fermeture, puis fsync du répertoire pour rendre l'entrée elle-même durable.
 * En cas d'échec, le fichier partiel est supprimé : aucune ligne PostgreSQL ne peut encore le désigner.
 * Limite : le protocole est vérifié par les tests, la durabilité matérielle dépend du disque et du système de fichiers.
 */
export async function writeStoredFileDurably(path: string, data: Uint8Array, mode = 0o600) {
  const file = await open(path, 'wx', mode);
  try {
    await file.writeFile(data);
    await file.sync();
  } catch (error) {
    await file.close().catch(() => {});
    await unlink(path).catch(() => {});
    throw error;
  }
  try {
    await file.close();
    await syncDirectory(dirname(path));
  } catch (error) {
    await unlink(path).catch(() => {});
    throw error;
  }
}

async function syncDirectory(path: string) {
  // Windows (développement hors Docker) ne permet pas d'ouvrir un répertoire : rien à synchroniser.
  if (process.platform === 'win32') return;
  const directory = await open(path, constants.O_RDONLY | (constants.O_DIRECTORY ?? 0));
  try {
    await directory.sync();
  } finally {
    await directory.close().catch(() => {});
  }
}
