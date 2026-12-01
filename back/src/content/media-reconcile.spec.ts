import { mkdir, mkdtemp, readdir, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultStorageRoots, formatReconcileReport, reconcileMedia } from './media-reconcile.js';

const a = '00000000-0000-4000-a000-00000000000a';
const b = '00000000-0000-4000-a000-00000000000b';
const c = '00000000-0000-4000-a000-00000000000c';
const d = '00000000-0000-4000-a000-00000000000d';
const now = new Date('2026-12-01T12:00:00Z');
const old = new Date('2026-11-30T09:00:00Z');

describe('Concordance PostgreSQL / médias (lecture seule)', () => {
  let root: string;
  let roots: ReturnType<typeof defaultStorageRoots>;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'projetassos-reconcile-'));
    roots = defaultStorageRoots(join(root, 'storage', 'avatars')).map(item =>
      ({ ...item, directory: item.prefix === 'avatars' ? item.directory : join(root, item.directory) }));
    for (const item of roots) await mkdir(item.directory, { recursive: true });
    const file = async (directory: string, name: string, at = old) => {
      await writeFile(join(directory, name), 'x');
      await utimes(join(directory, name), at, at);
    };
    await file(roots[0].directory, `${a}.png`);
    await file(roots[0].directory, `${b}.pdf`);
    await file(roots[0].directory, `${c}.webp`, new Date(now.getTime() - 5 * 60_000));
    await file(roots[1].directory, `${d}.gpx`);
    await file(roots[0].directory, 'notes.txt');
    await mkdir(join(roots[0].directory, 'sous-dossier'));
    await symlink(join(root, 'ailleurs.png'), join(roots[0].directory, `${d}.png`)).catch(() => {});
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it('distingue références manquantes, orphelins anciens, fichiers récents et entrées ignorées', async () => {
    const references = [
      { id: a, path: `content/${a}.png` },
      { id: d, path: `trails/${d}.gpx` },
      { id: c, path: `avatars/${c}.webp` },
    ];
    const before = await readdir(roots[0].directory);
    const report = await reconcileMedia(roots, async () => references, { now });
    expect(report).toMatchObject({ referenced: 3, present: 4 });
    expect(report.missing).toEqual([{ id: c, path: `avatars/${c}.webp` }]);
    expect(report.orphans).toEqual([{ path: `content/${b}.pdf`, sizeBytes: 1, ageHours: 27 }]);
    expect(report.recent).toEqual([{ path: `content/${c}.webp`, ageMinutes: 5 }]);
    expect(report.ignored.map(item => item.kind).sort()).toEqual(expect.arrayContaining(['nom inattendu', 'répertoire']));
    if (process.platform !== 'win32')
      expect(report.ignored).toContainEqual({ path: `content/${d}.png`, kind: 'lien symbolique' });
    expect(await readdir(roots[0].directory)).toEqual(before);
    expect(formatReconcileReport(report)).toContain('Aucun fichier n’a été modifié ni supprimé.');
  });

  it('écarte un import validé ou une suppression survenus pendant l’analyse', async () => {
    let call = 0;
    const report = await reconcileMedia(roots, async () => (call++ === 0
      ? [{ id: a, path: `content/${a}.png` }, { id: 'supprimé', path: `content/${'e'.repeat(8)}-0000-4000-a000-000000000000.png` }]
      : [{ id: a, path: `content/${a}.png` }, { id: b, path: `content/${b}.pdf` }, { id: d, path: `trails/${d}.gpx` }]), { now });
    expect(report.orphans).toEqual([]);
    expect(report.missing).toEqual([]);
  });

  it('refuse un répertoire de stockage remplacé par un lien symbolique', async ({ skip }) => {
    if (process.platform === 'win32') skip();
    await rm(roots[1].directory, { recursive: true });
    await symlink('/etc', roots[1].directory, 'dir');
    await expect(reconcileMedia(roots, async () => [])).rejects.toThrow('lien symbolique');
  });
});
