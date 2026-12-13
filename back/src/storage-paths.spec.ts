import { join } from 'node:path';
import { NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { defaultStorageRoots } from './content/media-reconcile.js';
import { gpxPath } from './content/trails.js';
import { readAvatarFile } from './profiles/avatar-files.js';
import { storageDirectories, storageZones, storedFilePath, storedFilename } from './storage-paths.js';

const id = '0f9c3a52-6c1e-4f0b-9a2d-3b4c5d6e7f80';

describe('Chemins de stockage partagés', () => {
  it('résout les clés existantes à l’identique (minuscules et majuscules acceptées comme avant)', () => {
    expect(storedFilePath('content', `content/${id}.png`)).toBe(join('storage', 'content-images', `${id}.png`));
    expect(storedFilePath('content', `content/${id.toUpperCase()}.PDF`)).toBe(join('storage', 'content-images', `${id.toUpperCase()}.PDF`));
    expect(storedFilePath('trails', `trails/${id}.gpx`)).toBe(join('storage', 'trails', `${id}.gpx`));
    expect(storedFilePath('documents', `documents/${id}.csv`)).toBe(join('storage', 'documents', `${id}.csv`));
  });

  it.each([
    `content/../${id}.png`, `content/${id}.png/..`, `trails/${id}.png`, `content/${id}.gif`,
    `avatars/${id}.webp`, `/content/${id}.png`, `content/sous/${id}.png`, '',
  ])('refuse la clé « %s » dans la zone content', key => {
    expect(storedFilePath('content', key)).toBeUndefined();
  });

  it('applique le même motif au GPX servi, aux avatars et à la concordance', async () => {
    expect(gpxPath(`trails/${id}.gpx`)).toBe(storedFilePath('trails', `trails/${id}.gpx`));
    expect(() => gpxPath(`trails/../${id}.gpx`)).toThrow(NotFoundException);
    expect(await readAvatarFile('storage/avatars', `avatars/../${id}.webp`)).toBeUndefined();
    expect(storedFilename({ prefix: 'avatars', filename: storageZones('a')[2].filename }, `avatars/${id.toUpperCase()}.webp`)).toBeUndefined();
    expect(defaultStorageRoots('storage/avatars')).toEqual(storageZones('storage/avatars'));
  });

  it('contrôle au démarrage la racine et chaque zone, sans doublon', () => {
    const directories = storageDirectories('/volume/avatars');
    // Le répertoire des déclinaisons d'images (fichiers dérivés) est contrôlé comme les zones.
    expect(directories).toEqual(['storage', join('storage', 'content-images'), join('storage', 'trails'), '/volume/avatars',
      join('storage', 'documents'), join('storage', 'content-variants')]);
    expect(new Set(storageZones('x').map(zone => zone.prefix)).size).toBe(4);
  });
});
