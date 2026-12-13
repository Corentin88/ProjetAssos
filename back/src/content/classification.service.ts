import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { CategoryNavigationGroup } from '../../generated/prisma/client.js';
import type { Category, Prisma } from '../../generated/prisma/client.js';
import { SessionService } from '../auth/session.service.js';
import type { Principal } from '../auth/session.service.js';
import { lockAdvisory } from '../prisma/advisory-locks.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { ContentInputError } from './content-input.error.js';
import type { CategoryOrganizationDto, ClassificationDto } from './content.dto.js';
import { lockAdmin } from '../auth/admin-lock.js';
import { contentLog, contentSlug } from './content.shared.js';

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

const organizationSelect = { id: true, name: true, navigationGroup: true, displayOrder: true } as const;
type OrganizationRow = Pick<Category, keyof typeof organizationSelect>;

export function categoryOrganizationRevision(rows: OrganizationRow[]) {
  const entries = [...rows].sort((a, b) => a.id.localeCompare(b.id))
    .map(row => [row.id, row.name, row.navigationGroup, row.displayOrder]);
  return createHash('sha256').update(JSON.stringify(entries)).digest('hex');
}

function assertOrganizationRevision(rows: OrganizationRow[], expected: string) {
  if (categoryOrganizationRevision(rows) !== expected)
    throw new ConflictException('Les catégories ont changé. Actualisez le classement avant de l’enregistrer.');
}

async function appendPosition(tx: Prisma.TransactionClient, navigationGroup: CategoryNavigationGroup) {
  const last = await tx.category.findFirst({
    where: { navigationGroup }, orderBy: { displayOrder: 'desc' }, select: { displayOrder: true },
  });
  return (last?.displayOrder ?? -1) + 1;
}

async function closePosition(tx: Prisma.TransactionClient, category: Pick<Category, 'navigationGroup' | 'displayOrder'>) {
  await tx.category.updateMany({
    where: { navigationGroup: category.navigationGroup, displayOrder: { gt: category.displayOrder } },
    data: { displayOrder: { decrement: 1 } },
  });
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
    if (kind !== 'categories' && (dto.visual !== undefined || dto.defaultCoverMediaId !== undefined
      || dto.navigationGroup !== undefined || dto.expectedNavigationRevision !== undefined))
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
      let item: Pick<Category, 'id' | 'name' | 'slug'> & Partial<Pick<Category,
        'defaultCoverMediaId' | 'navigationGroup' | 'displayOrder'>> & { visual?: ReturnType<typeof categoryVisual> };
      if (kind === 'categories') {
        if (dto.expectedNavigationRevision !== undefined) {
          const current = await tx.category.findMany({ select: organizationSelect });
          assertOrganizationRevision(current, dto.expectedNavigationRevision);
        }
        const group = dto.navigationGroup ?? CategoryNavigationGroup.SECTIONS;
        const previous = id && dto.navigationGroup
          ? await tx.category.findUniqueOrThrow({ where: { id }, select: { navigationGroup: true, displayOrder: true } })
          : undefined;
        const position = !id || (previous && previous.navigationGroup !== group)
          ? { navigationGroup: group, displayOrder: await appendPosition(tx, group) }
          : undefined;
        const category = id
          ? await tx.category.update({ where: { id }, data: { name, ...visual, ...cover, ...position } })
          : await tx.category.create({ data: { name, slug, ...visual, ...cover, navigationGroup: group, displayOrder: position!.displayOrder } });
        if (previous && position) await closePosition(tx, previous);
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
      return {
        id: item.id, nom: item.name, slug: item.slug, visual: item.visual, defaultCoverMediaId: item.defaultCoverMediaId,
        navigationGroup: item.navigationGroup, displayOrder: item.displayOrder,
      };
    });
  }

  organize(actor: Principal, dto: CategoryOrganizationDto) {
    const groups = Object.values(CategoryNavigationGroup);
    const arrangement = groups.flatMap(navigationGroup => dto[navigationGroup].map((id, displayOrder) => ({
      id: id.toLowerCase(), navigationGroup, displayOrder,
    })));
    if (new Set(arrangement.map(row => row.id)).size !== arrangement.length)
      throw new BadRequestException('Une catégorie doit apparaître une seule fois.');

    return this.prisma.$transaction(async tx => {
      await lockAdmin(tx, this.sessions, actor);
      await lockAdvisory(tx, 'categoryNames');
      const current = await tx.category.findMany({ select: organizationSelect });
      assertOrganizationRevision(current, dto.expectedRevision);
      const byId = new Map(current.map(row => [row.id, row]));
      if (arrangement.length !== current.length || arrangement.some(row => !byId.has(row.id)))
        throw new BadRequestException('Le classement doit contenir toutes les catégories existantes.');
      for (const { id, navigationGroup, displayOrder } of arrangement) {
        const row = byId.get(id)!;
        if (row.navigationGroup !== navigationGroup || row.displayOrder !== displayOrder)
          await tx.category.update({ where: { id }, data: { navigationGroup, displayOrder } });
      }
      await contentLog(tx, actor.userId, 'CATEGORY', null, 'UPDATE', 'Organisation des catégories enregistrée.');
    });
  }

  remove(actor: Principal, kind: Classification, id: string) {
    // Les liens vers les versions d'articles et les médias (tables de jonction) disparaissent par cascade.
    return this.prisma.$transaction(async (tx) => {
      await lockAdmin(tx, this.sessions, actor);
      if (kind === 'categories') {
        await lockAdvisory(tx, 'categoryNames');
        const category = await tx.category.delete({ where: { id } });
        await closePosition(tx, category);
      } else await tx.tag.delete({ where: { id } });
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
