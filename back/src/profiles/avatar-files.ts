import { Logger } from '@nestjs/common';
import { mkdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { Prisma } from '../../generated/prisma/client.js';
import { readStoredFile, StoredFileError, writeStoredFileDurably } from '../stored-file.js';
import { avatarFilename, storedFilename } from '../storage-paths.js';

const avatarFile = (path: string | undefined) =>
  path === undefined ? undefined : storedFilename({ prefix: 'avatars', filename: avatarFilename }, path);

const logger = new Logger('AvatarFiles');

export function avatarPath(id: string) {
  return `avatars/${id}.webp`;
}

export async function writeAvatarFile(
  directory: string,
  path: string,
  image: Buffer,
) {
  const filename = avatarFile(path);
  if (!filename) throw new Error('Nom de fichier d’avatar invalide.');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeStoredFileDurably(join(directory, filename), image);
}

export async function readAvatarFile(directory: string, path: string) {
  const filename = avatarFile(path);
  if (!filename) return undefined;
  // Fichier absent, lien symbolique ou fichier spécial : traité comme un avatar indisponible.
  return readStoredFile(join(directory, filename)).catch((error: unknown) => {
    if (error instanceof StoredFileError) return undefined;
    throw error;
  });
}

export async function removeAvatarRecord(
  tx: Prisma.TransactionClient,
  id?: string | null,
) {
  if (!id) return undefined;
  const result = await tx.media.deleteMany({
    where: { id, path: avatarPath(id), profiles: { none: {} } },
  });
  return result.count ? avatarPath(id) : undefined;
}

export async function removeAvatarFile(directory: string, path?: string) {
  const filename = avatarFile(path);
  if (!filename) return;
  try {
    await unlink(join(directory, filename));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      logger.warn('Un ancien fichier d’avatar doit être purgé.');
  }
}
