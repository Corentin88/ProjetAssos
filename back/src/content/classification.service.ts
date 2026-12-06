import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { SessionService } from '../auth/session.service.js';
import type { Principal } from '../auth/session.service.js';
import { lockAdvisory } from '../prisma/advisory-locks.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { ContentInputError } from './content-input.error.js';
import type { ClassificationDto } from './content.dto.js';
import { contentLog, contentSlug, lockAdmin } from './content.shared.js';

export type Classification = 'categories' | 'tags';

export function classification(kind: string): Classification {
  if (kind !== 'categories' && kind !== 'tags') throw new BadRequestException();
  return kind;
}

/** Une catégorie affiche soit une icône, soit une image de la médiathèque, jamais les deux. */
export function categoryVisual(category: { icon: string | null; visualMediaId: string | null }) {
  if (category.icon) return { icon: category.icon };
  if (category.visualMediaId) return { mediaId: category.visualMediaId };
  return null;
}

/** Catégories et étiquettes : création, renommage et suppression, avec unicité des libellés. */
@Injectable()
export class ClassificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
  ) {}

  save(actor: Principal, kind: Classification, dto: ClassificationDto, id?: string) {
    const name = dto.nom.trim();
    if (!name) throw new BadRequestException();
    if (kind !== 'categories' && (dto.visual !== undefined || dto.defaultCoverMediaId !== undefined))
      throw new BadRequestException();
    if (dto.visual && Boolean(dto.visual.icon) === Boolean(dto.visual.mediaId))
      throw new ContentInputError('Choisissez une icône ou une image pour la catégorie.');
    return this.prisma.$transaction(async (tx) => {
      await lockAdmin(tx, this.sessions, actor);
      // L'index unique est sensible à la casse : deux créations simultanées de « Rando » et « rando »
      // passeraient toutes deux le comptage. Le verrou consultatif ordonne ces vérifications par type.
      await lockAdvisory(tx, kind === 'categories' ? 'categoryNames' : 'tagNames');
      const where = { name: { equals: name, mode: 'insensitive' as const }, ...(id ? { id: { not: id } } : {}) };
      const duplicates = kind === 'categories' ? await tx.category.count({ where }) : await tx.tag.count({ where });
      if (duplicates) throw new ConflictException();
      const slug = contentSlug(name);
      const visual = dto.visual === undefined ? {} : {
        icon: dto.visual?.icon ?? null,
        visualMediaId: dto.visual?.mediaId ?? null,
      };
      if (visual.visualMediaId && !(await tx.media.findFirst({
        where: { id: visual.visualMediaId, type: 'IMAGE', path: { startsWith: 'content/' } },
        select: { id: true },
      }))) throw new ContentInputError('L’image sélectionnée est indisponible.');
      if (dto.defaultCoverMediaId) {
        // Même ligne que le FOR UPDATE de la suppression. Le média reste valide jusqu’à la création du lien.
        const image = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM media WHERE id = ${dto.defaultCoverMediaId}::uuid
            AND type = 'IMAGE' AND path LIKE 'content/%' AND preview_of_id IS NULL
          FOR KEY SHARE
        `;
        if (!image.length) throw new ContentInputError('La photographie de couverture est indisponible.');
      }
      const cover = dto.defaultCoverMediaId === undefined ? {} : { defaultCoverMediaId: dto.defaultCoverMediaId };
      let item: { id: string; name: string; slug: string; visual?: ReturnType<typeof categoryVisual>; defaultCoverMediaId?: string | null };
      if (kind === 'categories') {
        const category = id
          ? await tx.category.update({ where: { id }, data: { name, ...visual, ...cover } })
          : await tx.category.create({ data: { name, slug, ...visual, ...cover } });
        item = { ...category, visual: categoryVisual(category) };
      } else {
        item = id
          ? await tx.tag.update({ where: { id }, data: { name } })
          : await tx.tag.create({ data: { name, slug } });
      }
      await contentLog(
        tx,
        actor.userId,
        kind === 'categories' ? 'CATEGORY' : 'TAG',
        item.id,
        id ? 'UPDATE' : 'CREATE',
        'Classement enregistré.',
      );
      return { id: item.id, nom: item.name, slug: item.slug, visual: item.visual, defaultCoverMediaId: item.defaultCoverMediaId };
    });
  }

  remove(actor: Principal, kind: Classification, id: string) {
    // Les liens vers les versions d'articles et les médias (tables de jonction) disparaissent par cascade.
    return this.prisma.$transaction(async (tx) => {
      await lockAdmin(tx, this.sessions, actor);
      if (kind === 'categories') await tx.category.delete({ where: { id } });
      else await tx.tag.delete({ where: { id } });
      await contentLog(
        tx,
        actor.userId,
        kind === 'categories' ? 'CATEGORY' : 'TAG',
        id,
        'DELETE',
        'Classement supprimé.',
      );
    });
  }
}
