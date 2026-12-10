import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { ArticlesService } from './articles.service.js';
import { categoryOrganizationRevision, categoryVisual } from './classification.service.js';
import { MediaService } from './media.service.js';

/**
 * Instantané d'administration servi par GET /admin/content (le site public utilise depuis le lot
 * PERF-1 des réponses découpées, voir PublicArticlesService).
 * Articles, catégories, tags, médias et réglages d'accueil sont lus dans UNE transaction REPEATABLE READ :
 * toutes les lectures voient le même état de la base, si bien qu'un article ne peut pas référencer une
 * catégorie ou un média absent de la même réponse, même pendant des écritures concurrentes.
 */
@Injectable()
export class ContentSnapshotService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly articles: ArticlesService,
    private readonly media: MediaService,
  ) {}

  build(metadataOnly = false) {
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
        const items = metadataOnly ? [] : await articles.list(tx);
        const trashCount = metadataOnly ? await tx.article.count({
          where: { status: 'TRASHED', versions: { some: {} } },
        }) : undefined;
        const categories = await tx.category.findMany({
          select: { ...select, icon: true, visualMediaId: true, defaultCoverMediaId: true, navigationGroup: true, displayOrder: true },
          orderBy: { name: 'asc' },
        });
        const tags = await tx.tag.findMany({ select, orderBy: { name: 'asc' } });
        const medias = await media.list(tx);
        const home = await tx.homeBanner.findUnique({
          where: { id: 1 },
          select: { defaultArticleCoverId: true, featuredSeconds: true },
        });
        const classify = (item: (typeof tags)[number]) => ({
          id: item.id,
          nom: item.name,
          slug: item.slug,
          articleCount: new Set(item.articles.map((a) => a.version.articleId)).size,
          mediaCount: item._count.media,
        });
        return {
          articles: items,
          trashCount,
          categoryOrganizationRevision: categoryOrganizationRevision(categories),
          categories: categories.map(item => ({
            ...classify(item),
            navigationGroup: item.navigationGroup,
            displayOrder: item.displayOrder,
            visual: categoryVisual(item),
            defaultCoverMediaId: item.defaultCoverMediaId,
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
