import { ConflictException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';

/**
 * Unicité des noms dans la médiathèque (lot 4).
 * - Un nom de média est unique par emplacement : un dossier, ou la racine (folder_id NULL).
 * - Un nom de dossier est unique sous un même parent, la racine comprise (parent_id NULL).
 * - Comparaison insensible à la casse et aux espaces de début et de fin : lower(btrim(name)).
 * Les contrôles ci-dessous utilisent les mêmes expressions SQL que les index uniques de la migration
 * 20261203000300_media_unique_names : la normalisation est celle de PostgreSQL, sans écart possible avec JS.
 * Ils donnent un message clair avant tout traitement coûteux ; les index restent la garantie finale,
 * y compris entre deux requêtes concurrentes.
 */
export const mediaNameIndex = 'media_location_name_key';
/** Conflit de nom : son message, sans détail interne, est transmis tel quel à l'administrateur (voir http.ts). */
export class NameConflictError extends ConflictException {}

export const folderNameIndex = 'media_folders_parent_name_key';

type Db = Pick<Prisma.TransactionClient, '$queryRaw'>;

// Médias soumis à la règle : tous sauf les aperçus de PDF générés (previewOfId) et les avatars personnels.
// Prédicat identique à celui de l'index partiel media_location_name_key.
const governed = (alias: string) => Prisma.raw(`${alias}.preview_of_id IS NULL AND ${alias}.path NOT LIKE 'avatars/%'`);
const sameName = (left: string, right: string) => Prisma.raw(`lower(btrim(${left}.name)) = lower(btrim(${right}.name))`);

/** Violation de l'index unique indiqué, qu'elle provienne d'une requête Prisma (P2002) ou de SQL brut (P2010). */
export function violatesIndex(error: unknown, index: string) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || (error.code !== 'P2002' && error.code !== 'P2010')) return false;
  const cause = (error.meta?.driverAdapterError as { cause?: { originalCode?: string; constraint?: { index?: string } } } | undefined)?.cause;
  return cause?.originalCode === '23505' && cause.constraint?.index === index;
}

async function location(db: Db, folderId?: string | null) {
  if (!folderId) return 'à la racine de la médiathèque';
  const [folder] = await db.$queryRaw<{ name: string }[]>`SELECT name FROM media_folders WHERE id = ${folderId}::uuid`;
  return folder ? `dans le dossier « ${folder.name} »` : 'dans ce dossier';
}

function quoted(names: string[]) {
  const shown = names.slice(0, 5).map(name => `« ${name} »`).join(', ');
  return names.length > 5 ? `${shown}…` : shown;
}

export async function mediaNameConflict(db: Db, name: string, folderId?: string | null) {
  return new NameConflictError(
    `Un média nommé « ${name.trim()} » existe déjà ${await location(db, folderId)}. Choisissez un autre nom ou utilisez le média existant.`,
  );
}

/** Refuse un nom de média déjà pris dans l'emplacement ; `exceptId` exclut le média renommé lui-même. */
export async function assertMediaNameFree(db: Db, name: string, folderId?: string | null, exceptId?: string) {
  const rows = await db.$queryRaw<unknown[]>`
    SELECT 1 FROM media m
    WHERE ${governed('m')} AND m.folder_id IS NOT DISTINCT FROM ${folderId ?? null}::uuid
      AND lower(btrim(m.name)) = lower(btrim(${name})) AND m.id IS DISTINCT FROM ${exceptId ?? null}::uuid
    LIMIT 1`;
  if (rows.length) throw await mediaNameConflict(db, name, folderId);
}

export async function folderNameConflict(db: Db, name: string, parentId?: string | null) {
  return new NameConflictError(
    `Un dossier nommé « ${name.trim()} » existe déjà ${await location(db, parentId)}. Choisissez un autre nom.`,
  );
}

/** Refuse un nom de dossier déjà pris sous le même parent ; `exceptId` exclut le dossier renommé lui-même. */
export async function assertFolderNameFree(db: Db, name: string, parentId?: string | null, exceptId?: string) {
  const rows = await db.$queryRaw<unknown[]>`
    SELECT 1 FROM media_folders f
    WHERE f.parent_id IS NOT DISTINCT FROM ${parentId ?? null}::uuid
      AND lower(btrim(f.name)) = lower(btrim(${name})) AND f.id IS DISTINCT FROM ${exceptId ?? null}::uuid
    LIMIT 1`;
  if (rows.length) throw await folderNameConflict(db, name, parentId);
}

/**
 * Noms des médias déplacés qui entreraient en conflit dans la destination : avec un média qui y reste,
 * ou entre médias déplacés ensemble. Un média déjà présent dans la destination ne se gêne pas lui-même.
 */
export async function moveConflicts(db: Db, ids: string[], folderId: string | null) {
  const moved = Prisma.join(ids.map(id => Prisma.sql`${id}::uuid`));
  const rows = await db.$queryRaw<{ name: string }[]>`
    SELECT DISTINCT m.name FROM media m
    WHERE m.id IN (${moved}) AND (
      EXISTS (SELECT 1 FROM media o WHERE ${governed('o')} AND o.id NOT IN (${moved})
        AND o.folder_id IS NOT DISTINCT FROM ${folderId}::uuid AND ${sameName('o', 'm')})
      OR EXISTS (SELECT 1 FROM media o WHERE o.id IN (${moved}) AND o.id <> m.id AND ${sameName('o', 'm')})
    )
    ORDER BY m.name LIMIT 6`;
  return rows.map(row => row.name);
}

export async function moveConflict(db: Db, names: string[], folderId: string | null) {
  const place = await location(db, folderId);
  // Liste vide : conflit concurrent déjà résolu entre-temps ; le déplacement reste refusé en entier.
  if (!names.length)
    return new NameConflictError(`Déplacement impossible : un nom vient d'être utilisé ${place}. Actualisez la médiathèque puis réessayez. Aucun média n'a été déplacé.`);
  return new NameConflictError(names.length === 1
    ? `Déplacement impossible : un média nommé ${quoted(names)} existe déjà ${place}. Renommez ce média avant de le déplacer. Aucun média n'a été déplacé.`
    : `Déplacement impossible : ces noms seraient en double ${place} : ${quoted(names)}. Renommez ces médias avant de les déplacer. Aucun média n'a été déplacé.`);
}

/**
 * La suppression d'un dossier replace ses médias et ses sous-dossiers directs à la racine (ON DELETE SET NULL).
 * Retourne les noms qui y seraient en double. Le dossier supprimé est exclu : son nom se libère avec lui.
 */
export async function folderDeletionConflicts(db: Db, id: string) {
  const media = await db.$queryRaw<{ name: string }[]>`
    SELECT m.name FROM media m
    WHERE m.folder_id = ${id}::uuid AND ${governed('m')}
      AND EXISTS (SELECT 1 FROM media r WHERE r.folder_id IS NULL AND ${governed('r')} AND ${sameName('r', 'm')})
    ORDER BY m.name LIMIT 6`;
  const folders = await db.$queryRaw<{ name: string }[]>`
    SELECT c.name FROM media_folders c
    WHERE c.parent_id = ${id}::uuid
      AND EXISTS (SELECT 1 FROM media_folders r WHERE r.parent_id IS NULL AND r.id <> ${id}::uuid AND ${sameName('r', 'c')})
    ORDER BY c.name LIMIT 6`;
  return { media: media.map(row => row.name), folders: folders.map(row => row.name) };
}

export function folderDeletionConflict({ media, folders }: { media: string[]; folders: string[] }) {
  const reasons = [
    ...(media.length ? [`${media.length === 1 ? 'le média' : 'les médias'} ${quoted(media)} ${media.length === 1 ? 'existe' : 'existent'} déjà à la racine`] : []),
    ...(folders.length ? [`${folders.length === 1 ? 'le dossier' : 'les dossiers'} ${quoted(folders)} ${folders.length === 1 ? 'existe' : 'existent'} déjà à la racine`] : []),
  ];
  return new NameConflictError(
    `Impossible de supprimer ce dossier : ${reasons.join(' et ') || 'un de ses éléments porte un nom déjà utilisé à la racine'}. ` +
    'Renommez ou déplacez ces éléments avant de réessayer. Le dossier et son contenu sont conservés.',
  );
}
