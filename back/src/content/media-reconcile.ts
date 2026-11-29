import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { assertStorageDirectory } from '../stored-file.js';

/**
 * Concordance PostgreSQL / volume des médias, en lecture seule.
 * Ne supprime rien, ne suit aucun lien symbolique et ne lit que les répertoires de stockage connus.
 */
export type StorageRoot = { prefix: 'content' | 'trails' | 'avatars'; directory: string; filename: RegExp };
export type MediaReference = { id: string; path: string };

export type ReconcileReport = {
  checkedAt: string;
  referenced: number;
  present: number;
  /** Fichiers ordinaires sans ligne `media`, plus anciens que le délai de prudence. */
  orphans: { path: string; sizeBytes: number; ageHours: number }[];
  /** Fichiers sans référence mais récents : import peut-être en cours, jamais signalés comme orphelins. */
  recent: { path: string; ageMinutes: number }[];
  /** Lignes `media` dont le fichier ordinaire attendu est absent. */
  missing: { id: string; path: string }[];
  /** Entrées ignorées : liens, répertoires, fichiers spéciaux ou noms inattendus. */
  ignored: { path: string; kind: string }[];
};

export const defaultStorageRoots = (avatarDirectory: string): StorageRoot[] => [
  { prefix: 'content', directory: 'storage/content-images', filename: /^[a-f0-9-]{36}\.(?:jpeg|png|webp|pdf)$/ },
  { prefix: 'trails', directory: 'storage/trails', filename: /^[a-f0-9-]{36}\.gpx$/ },
  { prefix: 'avatars', directory: avatarDirectory, filename: /^[a-f0-9-]{36}\.webp$/ },
];

function entryKind(entry: { isSymbolicLink(): boolean; isDirectory(): boolean; isFile(): boolean }) {
  if (entry.isSymbolicLink()) return 'lien symbolique';
  if (entry.isDirectory()) return 'répertoire';
  return entry.isFile() ? 'nom inattendu' : 'fichier spécial';
}

/**
 * Les fichiers sont listés AVANT la lecture des références : un import validé pendant l'analyse
 * apparaît au pire comme fichier récent. Les anomalies sont ensuite revérifiées (base et disque)
 * pour écarter une suppression ou un import terminé entre-temps.
 */
export async function reconcileMedia(
  roots: StorageRoot[],
  loadReferences: () => Promise<MediaReference[]>,
  options: { now?: Date; minOrphanAgeMs?: number } = {},
): Promise<ReconcileReport> {
  const now = options.now ?? new Date();
  const minAge = options.minOrphanAgeMs ?? 60 * 60 * 1000;
  const files = new Map<string, { sizeBytes: number; modifiedAt: number }>();
  const ignored: ReconcileReport['ignored'] = [];
  for (const root of roots) {
    await assertStorageDirectory(root.directory);
    const entries = await readdir(root.directory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const entry of entries) {
      const path = `${root.prefix}/${entry.name}`;
      if (!entry.isFile() || !root.filename.test(entry.name)) {
        ignored.push({ path, kind: entryKind(entry) });
        continue;
      }
      // lstat : jamais de lecture au travers d'un lien remplacé entre readdir et ce contrôle.
      const stats = await lstat(join(root.directory, entry.name)).catch(() => undefined);
      if (stats?.isFile()) files.set(path, { sizeBytes: stats.size, modifiedAt: stats.mtimeMs });
    }
  }

  const references = await loadReferences();
  const managed = references.filter(reference => roots.some(root => reference.path.startsWith(`${root.prefix}/`)));
  const referenced = new Set(managed.map(reference => reference.path));
  const orphanCandidates = [...files].filter(([path]) => !referenced.has(path));
  const missingCandidates = managed.filter(reference => !files.has(reference.path));

  // Deuxième lecture : un fichier référencé entre-temps n'est plus orphelin, une ligne supprimée n'est plus manquante.
  const confirmed = new Set((await loadReferences()).map(reference => reference.path));
  const orphans: ReconcileReport['orphans'] = [];
  const recent: ReconcileReport['recent'] = [];
  for (const [path, file] of orphanCandidates) {
    if (confirmed.has(path)) continue;
    const age = now.getTime() - file.modifiedAt;
    if (age < minAge) recent.push({ path, ageMinutes: Math.max(0, Math.floor(age / 60_000)) });
    else orphans.push({ path, sizeBytes: file.sizeBytes, ageHours: Math.floor(age / 3_600_000) });
  }
  const missing: ReconcileReport['missing'] = [];
  for (const reference of missingCandidates) {
    if (!confirmed.has(reference.path)) continue;
    const root = roots.find(candidate => reference.path.startsWith(`${candidate.prefix}/`))!;
    const name = reference.path.slice(root.prefix.length + 1);
    const stats = await lstat(join(root.directory, name)).catch(() => undefined);
    if (!stats?.isFile()) missing.push(reference);
  }

  return {
    checkedAt: now.toISOString(),
    referenced: managed.length,
    present: files.size,
    orphans: orphans.sort((a, b) => a.path.localeCompare(b.path)),
    recent,
    missing: missing.sort((a, b) => a.path.localeCompare(b.path)),
    ignored,
  };
}

export function formatReconcileReport(report: ReconcileReport) {
  const lines = [
    `Concordance médias au ${report.checkedAt}`,
    `Références PostgreSQL : ${report.referenced} · fichiers présents : ${report.present}`,
    `Références sans fichier : ${report.missing.length}`,
    ...report.missing.map(item => `  - ${item.path} (média ${item.id})`),
    `Fichiers orphelins (plus d’une heure) : ${report.orphans.length}`,
    ...report.orphans.map(item => `  - ${item.path} · ${item.sizeBytes} octets · ${item.ageHours} h`),
    `Fichiers récents non référencés (import possible en cours) : ${report.recent.length}`,
    `Entrées ignorées : ${report.ignored.length}`,
    ...report.ignored.map(item => `  - ${item.path} (${item.kind})`),
    'Aucun fichier n’a été modifié ni supprimé.',
  ];
  return lines.join('\n');
}
