import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertStorageDirectory, openStoredFile, readStoredFile, StoredFileError } from './stored-file.js';

describe('Lecture des fichiers stockés', () => {
  let root: string;
  let links = true;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'projetassos-stored-'));
    await writeFile(join(root, 'secret.txt'), 'hors stockage');
    await mkdir(join(root, 'storage'));
    await writeFile(join(root, 'storage', 'ok.gpx'), '<gpx/>');
    await writeFile(join(root, 'storage', 'vide.gpx'), '');
    try {
      await symlink(join(root, 'secret.txt'), join(root, 'storage', 'lien.gpx'));
      await symlink(join(root, 'storage'), join(root, 'dossier-lie'), 'dir');
    } catch {
      // Windows sans privilège de création de lien : les cas Linux sont vérifiés en conteneur.
      links = false;
    }
  });
  afterAll(() => rm(root, { recursive: true, force: true }));

  it('lit un fichier ordinaire et applique la taille maximale', async () => {
    expect((await readStoredFile(join(root, 'storage', 'ok.gpx'))).toString()).toBe('<gpx/>');
    await expect(readStoredFile(join(root, 'storage', 'ok.gpx'), 3)).rejects.toBeInstanceOf(StoredFileError);
    await expect(readStoredFile(join(root, 'storage', 'vide.gpx'))).rejects.toBeInstanceOf(StoredFileError);
    await expect(readStoredFile(join(root, 'storage', 'absent.gpx'))).rejects.toBeInstanceOf(StoredFileError);
    await expect(openStoredFile(join(root, 'storage'))).rejects.toBeInstanceOf(StoredFileError);
  });

  it('refuse un lien symbolique final et un répertoire de stockage lié', async ({ skip }) => {
    if (!links || process.platform === 'win32') skip();
    await expect(readStoredFile(join(root, 'storage', 'lien.gpx'))).rejects.toBeInstanceOf(StoredFileError);
    await expect(assertStorageDirectory(join(root, 'dossier-lie'))).rejects.toThrow();
    await expect(assertStorageDirectory(join(root, 'storage'))).resolves.toBeUndefined();
    await expect(assertStorageDirectory(join(root, 'inexistant'))).resolves.toBeUndefined();
  });
});
