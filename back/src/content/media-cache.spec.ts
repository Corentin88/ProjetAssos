import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { SessionService } from '../auth/session.service.js';
import type { PrismaService } from '../prisma/prisma.module.js';
import { animatedImagePaths } from './animated-image.js';
import { imageSizes, imageVariant, prefersOriginal } from './image-variants.js';
import { MediaService } from './media.service.js';
import { readStoredFile } from '../stored-file.js';

vi.mock('./image-variants.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./image-variants.js')>()),
  imageSizes: vi.fn(),
  imageVariant: vi.fn(),
  prefersOriginal: vi.fn(),
}));
vi.mock('./animated-image.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./animated-image.js')>()),
  animatedImagePaths: vi.fn(),
}));
vi.mock('../stored-file.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../stored-file.js')>()),
  readStoredFile: vi.fn(),
}));

const id = '00000000-0000-4000-a000-0000000000a1';
const updatedAt = new Date('2026-12-01T10:00:00Z');

function service(found: unknown) {
  const findFirst = vi.fn().mockResolvedValue(found);
  const media = new MediaService({ media: { findFirst } } as unknown as PrismaService, {} as SessionService);
  return { media, findFirst };
}

describe('Revalidation des images', () => {
  it('répond « non modifié » après contrôle des droits quand l’ETag correspond à la version courante', async () => {
    const { media, findFirst } = service({ id, path: 'content/x.png', format: 'PNG', updatedAt });
    const etag = `"${id}.${updatedAt.getTime()}.miniature"`;
    await expect(media.file(id, true, true, `W/${etag}, "autre"`)).resolves.toEqual({ etag, notModified: true });
    // La requête SQL d’autorisation est toujours exécutée, même pour une revalidation.
    expect(findFirst).toHaveBeenCalledOnce();
  });

  it('refuse la revalidation d’un média devenu inaccessible, même avec un ETag valide', async () => {
    const { media, findFirst } = service(null);
    const etag = `"${id}.${updatedAt.getTime()}.original"`;
    await expect(media.file(id, false, false, etag)).rejects.toBeInstanceOf(NotFoundException);
    // Côté public, la recherche est restreinte aux médias utilisés par un contenu publié.
    const where = findFirst.mock.calls[0][0].where;
    expect(where.id).toBe(id);
    expect(where.OR).toBeDefined();
  });

  it('change d’ETag quand le fichier est remplacé ou selon la variante demandée', async () => {
    const { media } = service({ id, path: 'content/x.png', format: 'PNG', updatedAt: new Date(updatedAt.getTime() + 1) });
    const old = `"${id}.${updatedAt.getTime()}.miniature"`;
    // L’ancienne version ne donne pas de 304 : le fichier est relu (absent ici, donc 404 sans fuite de chemin).
    await expect(media.file(id, true, true, old)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('Déclinaisons publiques des images', () => {
  const item = { id, type: 'IMAGE', path: `content/${id}.jpeg`, format: 'JPEG', updatedAt, sizeBytes: 1000n };
  const variantEtag = `"${id}.${updatedAt.getTime()}.w768"`;
  const originalEtag = `"${id}.${updatedAt.getTime()}.original"`;
  function large(width = 1600) {
    vi.mocked(imageSizes).mockResolvedValue(new Map([[item.path, { width, height: width / 2 }]]));
    vi.mocked(animatedImagePaths).mockResolvedValue(new Set());
    vi.mocked(imageVariant).mockReset().mockResolvedValue(Buffer.from('webp'));
    vi.mocked(prefersOriginal).mockReturnValue(false);
    vi.mocked(readStoredFile).mockReset().mockResolvedValue(Buffer.from('original'));
  }

  it('contrôle la visibilité en base avant de répondre 304 avec l’ETag de la déclinaison', async () => {
    large();
    const { media, findFirst } = service(item);
    await expect(media.publicVariant(id, 768, `W/${variantEtag}`)).resolves.toEqual({ etag: variantEtag, notModified: true });
    expect(findFirst).toHaveBeenCalledOnce();
    expect(findFirst.mock.calls[0][0].where.OR).toBeDefined();
    expect(imageVariant).not.toHaveBeenCalled();
  });

  it('refuse une ancienne adresse de déclinaison dès que l’image n’est plus publiée, même avec son ETag', async () => {
    large();
    const { media } = service(null);
    await expect(media.publicVariant(id, 768, variantEtag)).rejects.toBeInstanceOf(NotFoundException);
    expect(imageVariant).not.toHaveBeenCalled();
  });

  it('sert la déclinaison WebP quand l’original est plus large', async () => {
    large();
    const { media } = service(item);
    await expect(media.publicVariant(id, 768)).resolves.toEqual({ etag: variantEtag, data: Buffer.from('webp'), mime: 'image/webp' });
    expect(imageVariant).toHaveBeenCalledWith(item.path, 'JPEG', 768, Infinity);
  });

  it('n’agrandit pas une image plus étroite : réencodage à sa largeur, exigé 10 % plus léger que l’original', async () => {
    large(700);
    const { media } = service(item);
    // 1 200 demandés pour un original de 700 px : rangé sous 768, la plus petite largeur qui le contient.
    await expect(media.publicVariant(id, 1200)).resolves.toMatchObject({ etag: variantEtag, mime: 'image/webp' });
    expect(imageVariant).toHaveBeenCalledWith(item.path, 'JPEG', 768, 900);
  });

  it('sert l’original, sans conversion ni 304 sur l’ETag de déclinaison, quand le réencodage ne l’allège pas', async () => {
    large(700);
    vi.mocked(prefersOriginal).mockReturnValue(true);
    const { media } = service(item);
    await expect(media.publicVariant(id, 768, originalEtag)).resolves.toEqual({ etag: originalEtag, notModified: true });
    await expect(media.publicVariant(id, 768)).resolves.toEqual({ etag: originalEtag, data: Buffer.from('original'), mime: 'image/jpeg' });
    expect(imageVariant).not.toHaveBeenCalled();
  });

  it('sert l’original d’une image animée (une conversion la figerait)', async () => {
    large();
    vi.mocked(animatedImagePaths).mockResolvedValue(new Set([`content/${id}.webp`]));
    const { media } = service({ ...item, format: 'WEBP', path: `content/${id}.webp` });
    vi.mocked(imageSizes).mockResolvedValue(new Map([[`content/${id}.webp`, { width: 1600, height: 800 }]]));
    await expect(media.publicVariant(id, 360)).resolves.toMatchObject({ etag: originalEtag, mime: 'image/webp' });
    expect(imageVariant).not.toHaveBeenCalled();
  });

  it('se replie sur l’original avec son propre ETag si la conversion est impossible ou différée', async () => {
    large();
    vi.mocked(imageVariant).mockResolvedValue(undefined);
    const { media } = service(item);
    await expect(media.publicVariant(id, 768)).resolves.toEqual({ etag: originalEtag, data: Buffer.from('original'), mime: 'image/jpeg' });
  });
});
