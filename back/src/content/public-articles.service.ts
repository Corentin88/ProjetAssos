import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import type { ArticleSignature } from '../../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { articleSignatureLabel } from '../profiles/public-name.js';
import { effectiveArticleDateSql } from './article-date.js';
import { ArticlesService } from './articles.service.js';
import { categoryVisual } from './classification.service.js';
import type { PublicArticlesQuery } from './content.dto.js';
import { publicMedias } from './media.service.js';
import { publicPageTexts } from './page-texts.js';
import {
  authorLabelSql, parisDaySql, publicArticleConditions, publicArticleOrder, publicBlockText, publishedSource,
} from './public-search.js';

/** Taille d'une page de la liste publique (12 cartes, comme l'ancienne pagination du navigateur). */
export const publicPageSize = 12;
/** Articles « récents » de l'accueil (§26) et capacité du carrousel « À la une ». */
const homeLatest = 6;
const carouselCapacity = 3;
/** Longueur de l'extrait d'une carte (articleExcerpt côté navigateur, en unités UTF-16). */
const excerptLength = 220;

type SummaryRow = {
  id: string; slug: string; createdAt: Date; carouselPosition: number | null; userId: string | null;
  title: string; date: Date; coverMediaId: string | null; authorNameFormat: ArticleSignature | null;
  firstName: string | null; lastName: string | null; hasProfile: boolean;
  categorieIds: string[]; tagIds: string[]; firstImageMediaId: string | null; excerptSource: string | null;
};

/**
 * Contenu public découpé : données communes du site, accueil, liste paginée avec
 * recherche, détail d'un article. Chaque réponse est lue dans une transaction REPEATABLE READ,
 * comme l'ancien instantané : un article ne référence jamais une catégorie, un tag ou un média
 * absent de la même réponse. Seuls les articles publiés (statut et version publiés) sont lus.
 */
@Injectable()
export class PublicArticlesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly articles: ArticlesService,
  ) {}

  private read<T>(work: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.prisma.$transaction(work, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15000 });
  }

  /** Données communes à toutes les pages publiques : catégories, tags, années, couverture par défaut. */
  site() {
    return this.read(async tx => {
      const categories = await tx.category.findMany({
        select: { id: true, name: true, slug: true, icon: true, visualMediaId: true, defaultCoverMediaId: true,
          navigationGroup: true, displayOrder: true },
        orderBy: { name: 'asc' },
      });
      const tags = await tx.tag.findMany({ select: { id: true, name: true, slug: true }, orderBy: { name: 'asc' } });
      const used = await tx.$queryRaw<{ id: string }[]>`
        SELECT DISTINCT link.category_id AS id FROM article_categories link
        JOIN article_versions v ON v.id = link.version_id AND v.kind = 'PUBLISHED'
        JOIN articles a ON a.id = v.article_id AND a.status = 'PUBLISHED'
        ORDER BY 1`;
      const years = await tx.$queryRaw<{ year: string }[]>`
        SELECT DISTINCT left(${parisDaySql}, 4) AS year ${publishedSource} ORDER BY 1 DESC`;
      const home = await tx.homeBanner.findUnique({ where: { id: 1 }, select: { defaultArticleCoverId: true } });
      const visible = new Set(used.map(row => row.id));
      // Règles de l'ancien instantané : visuel et couverture par défaut publiés seulement si la catégorie
      // contient un article visible (un pictogramme de type icône reste toujours publié).
      const presented = categories.map(item => ({
        id: item.id, nom: item.name, slug: item.slug,
        navigationGroup: item.navigationGroup, displayOrder: item.displayOrder,
        visual: visible.has(item.id) || item.icon ? categoryVisual(item) : null,
        defaultCoverMediaId: visible.has(item.id) ? item.defaultCoverMediaId : null,
      }));
      const defaultArticleCoverId = home?.defaultArticleCoverId ?? null;
      return {
        categories: presented,
        tags: tags.map(tag => ({ id: tag.id, nom: tag.name, slug: tag.slug })),
        usedCategoryIds: [...visible],
        years: years.map(row => row.year),
        defaultArticleCoverId,
        // Textes de présentation des pages publiques : lus avec les données communes, sans requête de plus.
        pageTexts: await publicPageTexts(tx),
        medias: await publicMedias(tx, [defaultArticleCoverId,
          ...presented.flatMap(category => [category.visual?.mediaId, category.defaultCoverMediaId])]),
      };
    });
  }

  /** Accueil (§26) : six derniers articles et carrousel (sélection manuelle complétée par les récents). */
  home() {
    return this.read(async tx => {
      const recent = await tx.$queryRaw<{ id: string }[]>`
        SELECT a.id ${publishedSource} ORDER BY ${effectiveArticleDateSql} DESC, a.id ASC LIMIT ${homeLatest}`;
      const selected = await tx.$queryRaw<{ id: string }[]>`
        SELECT a.id ${publishedSource} AND a.carousel_position IS NOT NULL ORDER BY a.carousel_position LIMIT ${carouselCapacity}`;
      const carousel = [...new Set([...selected, ...recent].map(row => row.id))].slice(0, carouselCapacity);
      const summaries = await this.summaries(tx, [...new Set([...recent.map(row => row.id), ...carousel])]);
      const home = await tx.homeBanner.findUnique({ where: { id: 1 }, select: { featuredSeconds: true } });
      const pick = (ids: string[]) => ids.flatMap(id => summaries.byId.get(id) ?? []);
      return {
        recents: pick(recent.map(row => row.id)),
        // Le carrousel affiche le premier paragraphe entier (coupé à trois lignes par le navigateur).
        carrousel: pick(carousel).map(item => ({ ...item, apercu: summaries.sources.get(item.id) ?? '' })),
        featuredSeconds: home?.featuredSeconds ?? 8,
        medias: summaries.medias,
      };
    });
  }

  /** Liste paginée, recherche et filtres (§24, §25). Une page hors limites est ramenée à la dernière. */
  list(query: PublicArticlesQuery) {
    const limit = query.limit ?? publicPageSize;
    const requested = query.page ?? 1;
    return this.read(async tx => {
      // Comptage et fenêtre en une requête : la page effective est bornée par le nombre de résultats.
      const rows = await tx.$queryRaw<{ id: string; total: number; page: number }[]>`
        WITH matches AS MATERIALIZED (
          SELECT a.id, ${effectiveArticleDateSql} AS date, v.title, ${authorLabelSql} AS author
          ${publishedSource} ${publicArticleConditions(query)}
        ), ranked AS (
          SELECT matches.id, count(*) OVER () AS total, row_number() OVER (ORDER BY ${publicArticleOrder(query)}) AS position
          FROM matches
        ), bounded AS (
          SELECT ranked.*, LEAST(${requested}::int, GREATEST(CEIL(ranked.total / ${limit}::numeric)::int, 1)) AS page FROM ranked
        )
        SELECT id, total::int AS total, page FROM bounded
        WHERE position > (page - 1) * ${limit}::int AND position <= page * ${limit}::int
        ORDER BY position`;
      // Aucune ligne seulement sans résultat : la page demandée est toujours ramenée dans les limites.
      const total = rows[0]?.total ?? 0;
      const pages = Math.ceil(total / limit);
      const page = rows[0]?.page ?? 1;
      const summaries = await this.summaries(tx, rows.map(row => row.id));
      return {
        articles: rows.flatMap(row => summaries.byId.get(row.id) ?? []),
        total, page, pages, limit,
        medias: summaries.medias,
      };
    });
  }

  /** Détail public d'un article par son slug, avec les seuls médias qu'il affiche. */
  detail(slug: string) {
    return this.read(async tx => {
      const article = await this.articles.publishedBySlug(slug, tx);
      if (!article) throw new NotFoundException();
      const imageIds = article.blocks.flatMap(block => [
        'mediaId' in block ? block.mediaId : undefined,
        ...('slides' in block ? block.slides?.map(slide => slide.mediaId) ?? [] : []),
      ]);
      return { article, medias: await publicMedias(tx, [article.coverMediaId, ...imageIds]) };
    });
  }

  /** Médias des cartes suggérées (couverture ou première image), absents des données communes. */
  async suggestionMedias(rows: { coverMediaId: string | null; firstImageMediaId: string | null }[]) {
    return publicMedias(this.prisma, rows.flatMap(row => [row.coverMediaId, row.firstImageMediaId]));
  }

  /**
   * Résumés des cartes d'articles : métadonnées, première image (firstArticleImage) et texte du
   * premier paragraphe (articleExcerpt), sans transférer les blocs. Requête de lecture en lot.
   */
  private async summaries(tx: Prisma.TransactionClient, ids: string[]) {
    if (!ids.length) return { byId: new Map<string, ReturnType<typeof presentSummary>>(), sources: new Map<string, string>(), medias: [] };
    const rows = await tx.$queryRaw<SummaryRow[]>`
      SELECT a.id, a.slug, a.created_at AS "createdAt", a.carousel_position AS "carouselPosition", a.user_id AS "userId",
        v.title, ${effectiveArticleDateSql} AS date, v.cover_media_id AS "coverMediaId",
        v.author_name_format AS "authorNameFormat", p.first_name AS "firstName", p.last_name AS "lastName",
        (p.user_id IS NOT NULL) AS "hasProfile",
        ARRAY(SELECT link.category_id FROM article_categories link JOIN categories c ON c.id = link.category_id
          WHERE link.version_id = v.id ORDER BY c.name, c.id) AS "categorieIds",
        ARRAY(SELECT link.tag_id FROM article_tags link JOIN tags t ON t.id = link.tag_id
          WHERE link.version_id = v.id ORDER BY t.name, t.id) AS "tagIds",
        image.media_id AS "firstImageMediaId", excerpt.text AS "excerptSource"
      FROM articles a
      JOIN article_versions v ON v.article_id = a.id AND v.kind = 'PUBLISHED'
      LEFT JOIN profiles p ON p.user_id = a.user_id
      LEFT JOIN LATERAL (
        SELECT COALESCE(b.media_id, slide.media_id) AS media_id FROM article_blocks b
        LEFT JOIN LATERAL (
          SELECT media_id FROM article_block_images WHERE block_id = b.id ORDER BY position LIMIT 1
        ) slide ON b.type = 'CAROUSEL'
        WHERE b.version_id = v.id AND
          ((b.type = 'IMAGE' AND b.media_id IS NOT NULL) OR (b.type = 'CAROUSEL' AND slide.media_id IS NOT NULL))
        ORDER BY b.position LIMIT 1
      ) image ON true
      LEFT JOIN LATERAL (
        SELECT ${publicBlockText} AS text FROM article_blocks b
        WHERE b.version_id = v.id AND b.type = 'PARAGRAPH'
          AND COALESCE(b.data->>'kind', '') NOT IN ('randonnee', 'localisation')
          AND ${publicBlockText} <> ''
        ORDER BY b.position LIMIT 1
      ) excerpt ON true
      WHERE a.status = 'PUBLISHED' AND a.id IN (${Prisma.join(ids.map(id => Prisma.sql`${id}::uuid`))})`;
    const byId = new Map(rows.map(row => [row.id, presentSummary(row)]));
    const sources = new Map(rows.map(row => [row.id, row.excerptSource ?? '']));
    const medias = await publicMedias(tx, rows.flatMap(row => [row.coverMediaId, row.firstImageMediaId]));
    return { byId, sources, medias };
  }
}

/** Carte d'article publique : mêmes valeurs que l'ancien article complet pour les champs affichés. */
function presentSummary(row: SummaryRow) {
  const format = row.authorNameFormat ?? 'FULL';
  const profile = row.hasProfile ? { firstName: row.firstName ?? '', lastName: row.lastName ?? '' } : null;
  return {
    id: row.id,
    slug: row.slug,
    titre: row.title,
    // Signature Admin ou Association : aucun lien vers le profil du rédacteur.
    auteurId: format !== 'ADMIN' && format !== 'ASSOCIATION' ? row.userId ?? '' : '',
    auteurLabel: articleSignatureLabel(profile, format),
    createdAt: row.createdAt,
    publishedAt: row.date,
    coverMediaId: row.coverMediaId,
    firstImageMediaId: row.firstImageMediaId,
    extrait: row.excerptSource?.slice(0, excerptLength) ?? '',
    categorieIds: row.categorieIds,
    tagIds: row.tagIds,
    positionCarrousel: row.carouselPosition,
  };
}
