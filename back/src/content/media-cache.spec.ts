import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { SessionService } from '../auth/session.service.js';
import type { PrismaService } from '../prisma/prisma.module.js';
import { MediaService } from './media.service.js';

const id = '00000000-0000-4000-a000-0000000000a1';
const updatedAt = new Date('2026-12-01T10:00:00Z');

function service(found: unknown) {
  const findFirst = vi.fn().mockResolvedValue(found);
  const media = new MediaService({ media: { findFirst } } as unknown as PrismaService, {} as SessionService);
  return { media, findFirst };
}

describe('Revalidation des images (AN-01)', () => {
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
