import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { ArticlesService } from './articles.service.js';
import { categoryOrganizationRevision, categoryVisual } from './classification.service.js';
import { MediaService } from './media.service.js';

/**
 * Instantané du contenu servi par GET /content (public, mis en cache) et GET /admin/content.
 * Articles, catégories, tags, médias et réglages d'accueil sont lus dans UNE transaction REPEATABLE READ :
 * toutes les lectures voient le même état de la base, si bien qu'un article ne peut pas référencer une
 * catégorie ou un média absent de la même réponse, même pendant des écritures concurrentes.
 * La vue publique omet les compteurs d'usage ; le visuel et la couverture par défaut d'une catégorie n'y
 * figurent que si elle contient un article visible (un visuel de type icône reste toujours publié).
 */
@Injectable()
export class ContentSnapshotService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly articles: ArticlesService,
    private readonly media: MediaService,
  ) {}

  build(admin: boolean, metadataOnly = false) {
    const { articles, media } = this;
    return this.prisma.$transaction(
      async (tx) => {
        const select = {
          id: true,
          name: true,
          slug: true,
          articles: { select: { version: { select: { articleId: true } } } },
          _count: { select: { media: true } },
        } as const;
        const items = metadataOnly ? [] : await articles.list(admin, tx);
        const trashCount = metadataOnly ? await tx.article.count({
          where: { status: 'TRASHED', versions: { some: {} } },
        }) : undefined;
        const categories = await tx.category.findMany({
          select: { ...select, icon: true, visualMediaId: true, defaultCoverMediaId: true, navigationGroup: true, displayOrder: true },
          orderBy: { name: 'asc' },
        });
        const tags = await tx.tag.findMany({ select, orderBy: { name: 'asc' } });
        const medias = await media.list(admin, tx);
        const home = await tx.homeBanner.findUnique({
          where: { id: 1 },
          select: { defaultArticleCoverId: true, featuredSeconds: true },
        });
        const classify = (item: (typeof tags)[number]) => ({
          id: item.id,
          nom: item.name,
          slug: item.slug,
          ...(admin
            ? {
                articleCount: new Set(
                  item.articles.map((a) => a.version.articleId),
                ).size,
                mediaCount: item._count.media,
              }
            : {}),
        });
        const visibleCategories = new Set(items.flatMap(article => article.categorieIds));
        return {
          articles: items,
          trashCount,
          categoryOrganizationRevision: admin ? categoryOrganizationRevision(categories) : undefined,
          categories: categories.map(item => ({
            ...classify(item),
            navigationGroup: item.navigationGroup,
            displayOrder: item.displayOrder,
            visual: admin || visibleCategories.has(item.id) || item.icon ? categoryVisual(item) : null,
            defaultCoverMediaId: admin || visibleCategories.has(item.id) ? item.defaultCoverMediaId : null,
          })),
          tags: tags.map(classify),
          medias,
          defaultArticleCoverId: home?.defaultArticleCoverId ?? null,
          featuredSeconds: home?.featuredSeconds ?? 8,
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: 15000,
      },
    );
  }
}
