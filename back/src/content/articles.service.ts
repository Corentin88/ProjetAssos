import { createHash } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import type { ArticleStatus, PublicNameFormat } from '../../generated/prisma/client.js';
import { formatPublicName } from '../profiles/public-name.js';
import { SessionService } from '../auth/session.service.js';
import type { Principal } from '../auth/session.service.js';
import { PrismaService } from '../prisma/prisma.module.js';
import {
  AdminArticlesQuery,
  ArticleActionDto,
  ArticleDto,
  BlockDto,
  blockTypes,
} from './content.dto.js';
import { editorialDate, effectiveArticleDate, effectiveArticleDateSql } from './article-date.js';
import { lockAdmin } from '../auth/admin-lock.js';
import { contentLog, contentSlug } from './content.shared.js';
import { initialHomeBanner } from './home-settings.js';
import { ContentInputError } from './content-input.error.js';
import { mapBlockInput, presentMapBlock, storedMapBlock } from './map-blocks.js';
import { documentLibrary } from './documents.service.js';
import { TrailsService } from './trails.js';
import type { TrailDto } from './trails.js';
import { lockAdvisory } from '../prisma/advisory-locks.js';
import { articleFormatting, isContentLink, richTextProjection } from './rich-text.js';
import type { RichBlockDto } from './rich-text.js';

const articleInclude = {
  user: {
    select: { profile: { select: { firstName: true, lastName: true } } },
  },
  versions: {
    include: {
      blocks: { orderBy: { position: 'asc' }, include: {
        slides: { orderBy: { position: 'asc' } },
        documents: { orderBy: { position: 'asc' }, include: { document: { select: {
          extension: true, blockedAt: true, media: { select: { name: true, sizeBytes: true } },
        } } } },
      } },
      categories: {
        orderBy: [{ category: { name: 'asc' } }, { categoryId: 'asc' }],
      },
      tags: { orderBy: [{ tag: { name: 'asc' } }, { tagId: 'asc' }] },
      trail: true,
    },
  },
} satisfies Prisma.ArticleInclude;

type StoredArticle = Prisma.ArticleGetPayload<{
  include: typeof articleInclude;
}>;
type Version = StoredArticle['versions'][number];
const states = {
  DRAFT: 'brouillon',
  SCHEDULED: 'programme',
  PUBLISHED: 'publie',
  TRASHED: 'corbeille',
} as const;

const frontendType = Object.fromEntries(
  Object.entries(blockTypes).map(([key, value]) => [value, key]),
);

type PresentedBlock = Pick<Version['blocks'][number], 'id' | 'type' | 'data' | 'mediaId'> &
  Partial<Pick<Version['blocks'][number], 'slides' | 'documents'>>;

export function presentBlocks(version: { blocks: PresentedBlock[] }, admin = false) {
  return version.blocks.map((block) => {
    const mapBlock = storedMapBlock(block.type, block.data);
    if (mapBlock) return presentMapBlock(mapBlock, block.id, admin);
    if (block.type === 'PDF') return {
      ...(block.data as { text: string; pdf: { display: boolean; download: boolean; description?: string; presentation?: 'integrated' | 'link' } }),
      id: block.id, type: 'pdf' as const, ...(admin ? { mediaId: block.mediaId ?? undefined } : {}),
    };
    if (block.type === 'DOCUMENT') {
      const { title, description } = block.data as { title?: string; description?: string };
      return { id: block.id, type: 'document' as const, document: { title, description,
        items: block.documents?.map(({ mediaId, title, description, document }) => ({
          mediaId, title: title ?? undefined, description: description ?? undefined, name: document.media.name,
          extension: document.extension, sizeBytes: Number(document.media.sizeBytes),
          ...(admin ? { blocked: Boolean(document.blockedAt) } : {}),
        })) ?? [],
      } };
    }
    if (block.type === 'CAROUSEL') return {
      id: block.id,
      type: frontendType[block.type],
      slides: block.slides?.map(({ mediaId, alt, caption, viewPdf, downloadPdf }) => ({
        mediaId, alt, caption: caption ?? undefined, ...(alt === '' ? { decorative: true } : {}),
        ...(viewPdf ? { viewPdf: true } : {}), ...(downloadPdf ? { downloadPdf: true } : {}),
      })) ?? [],
    };
    const data = block.data as {
      text?: string;
      alt?: string;
      decorative?: boolean;
      url?: string;
      items?: string[];
      format?: RichBlockDto;
    };
    return {
      ...data,
      ...(data.format && richTextProjection(data.format)),
      id: block.id,
      type: frontendType[block.type],
      mediaId: block.mediaId ?? undefined,
    };
  });
}

// L’empreinte couvre l’état éditorial et les deux versions, indépendamment de leur ordre de lecture.
function articleRevision(article: StoredArticle) {
  const versions = [...article.versions].sort((a, b) => a.kind.localeCompare(b.kind));
  return createHash('sha256').update(JSON.stringify([
    article.status, article.publishedAt, article.scheduledAt, versions,
  ], (_key, value: unknown) => typeof value === 'bigint' ? value.toString() : value)).digest('hex');
}

function present(article: StoredArticle, admin: boolean) {
  const published = article.versions.find(
    (version) => version.kind === 'PUBLISHED',
  );
  const working = article.versions.find(
    (version) => version.kind === 'WORKING',
  );
  const version = (admin ? (working ?? published) : published)!;
  const profile = article.user?.profile;
  const authorNameFormat = version.authorNameFormat ?? 'FULL';
  const auteurLabel = formatPublicName(profile, authorNameFormat);
  return {
    id: article.id,
    slug: article.slug,
    statut: states[article.status],
    auteurId: admin || authorNameFormat !== 'ADMIN' ? article.userId ?? '' : '',
    auteurLabel,
    ...(admin ? {
      revision: articleRevision(article),
      editorialDate: version.editorialDate,
      publicEditorialDate: published ? effectiveArticleDate(article, published) : null,
      authorNameFormat,
      authorNameOptions: {
        FULL: formatPublicName(profile, 'FULL'),
        INITIAL: formatPublicName(profile, 'INITIAL'),
        ADMIN: 'Admin',
      },
    } : {}),
    createdAt: article.createdAt,
    updatedAt: version.updatedAt,
    publishedAt: effectiveArticleDate(article, version),
    programmeAt: admin ? article.scheduledAt : null,
    titre: version.title,
    blocks: presentBlocks(version, admin),
    coverMediaId: version.coverMediaId,
    categorieIds: version.categories.map((link) => link.categoryId),
    tagIds: version.tags.map((link) => link.tagId),
    publicSnapshot:
      admin && working && published && article.status === 'PUBLISHED'
        ? presentBlocks(published)
        : null,
    misEnAvant: article.carouselPosition !== null,
    positionCarrousel: article.carouselPosition,
    trail: version.trail ? {
      name: version.trail.name, description: version.trail.description,
      distance: version.trail.distance, elevationGain: version.trail.elevationGain,
      elevationLoss: version.trail.elevationLoss, duration: version.trail.duration,
      difficulty: version.trail.difficulty, mapPreview: version.trail.mapPreview,
      ...(admin ? { gpxMediaId: version.trail.gpxMediaId } : {}),
    } : null,
  };
}

function youtubeLink(value: string) {
  const url = URL.parse(value);
  if (!url || !['https:', 'http:'].includes(url.protocol)) return false;
  const host = url.host.toLowerCase();
  const id =
    host === 'youtu.be'
      ? url.pathname.slice(1)
      : [
            'youtube.com',
            'www.youtube.com',
            'm.youtube.com',
            'www.youtube-nocookie.com',
          ].includes(host)
        ? url.pathname === '/watch'
          ? url.searchParams.get('v')
          : url.pathname.match(/^\/(?:embed|shorts)\/([^/]+)$/)?.[1]
        : null;
  return Boolean(
    id && /^[\w-]{11}$/.test(id) && !url.username && !url.password,
  );
}

export function blockInput(block: BlockDto, position: number) {
  if (block.type === 'randonnee' || block.type === 'localisation' || block.type === 'carrousel' || block.type === 'pdf' || block.type === 'document')
    throw new ContentInputError('Ce bloc est disponible dans les articles.');
  const type = blockTypes[block.type];
  const { text, items, alt, mediaId } = block;
  const url = block.url?.trim();
  if (type === 'IMAGE') {
    if (!mediaId || (!block.decorative && !alt?.trim()))
      throw new ContentInputError(`Bloc ${position + 1} : choisissez une image et renseignez son texte alternatif.`);
    return { type, position, mediaId, data: {
      alt: block.decorative ? '' : alt!.trim(),
      ...(block.decorative ? { decorative: true } : {}),
      ...(block.viewPdf ? { viewPdf: true } : {}),
      ...(block.downloadPdf ? { downloadPdf: true } : {}),
      ...(text === undefined ? {} : { text: text.trim() }),
    } };
  }
  if (type === 'YOUTUBE' && url && !youtubeLink(url))
    throw new ContentInputError(`Bloc ${position + 1} : saisissez une adresse de vidéo YouTube valide.`);
  if (type === 'LINK' && url && !isContentLink(url))
    throw new ContentInputError(`Bloc ${position + 1} : corrigez l’adresse du lien.`);
  const data: Prisma.InputJsonObject = {
    ...(text !== undefined ? { text } : {}),
    ...(items !== undefined ? { items } : {}),
    ...(url !== undefined ? { url } : {}),
  };
  return { type, position, data };
}

export function carouselBlockInput(block: BlockDto, position: number) {
  // Jusqu’ici les alternatives de carrousel devaient être non vides. La chaîne vide identifie une image décorative.
  const slides = (block.slides ?? []).map(({ mediaId, alt, caption, decorative, viewPdf, downloadPdf }, index) => {
    if (!decorative && !alt.trim()) throw new ContentInputError(`Bloc ${position + 1}, image ${index + 1} : renseignez le texte alternatif.`);
    return { mediaId, position: index, alt: decorative ? '' : alt.trim(), caption: caption?.trim() || null, viewPdf, downloadPdf };
  });
  return { type: 'CAROUSEL' as const, position, slides: { create: slides } };
}

@Injectable()
export class ArticlesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ArticlesService.name);
  private timer?: NodeJS.Timeout;
  private publishing?: Promise<void>;
  // Échecs de publication programmée par article, en mémoire : journal exploitable sans répéter le même message.
  private readonly publishFailures = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly trails: TrailsService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => this.runScheduler(), 5000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.publishing;
  }

  private runScheduler() {
    this.publishing ??= this.publishDue()
      .catch(() => this.logger.warn('La publication programmée sera retentée.'))
      .finally(() => {
        this.publishing = undefined;
      });
  }

  /** Tous les articles, version de travail comprise (instantané d'administration). */
  async list(client: Prisma.TransactionClient = this.prisma) {
    const items = await client.article.findMany({ include: articleInclude });
    return items
      .filter((article) => article.versions.length)
      .map((article) => present(article, true))
      .sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime() || a.id.localeCompare(b.id));
  }

  /** Article publié présenté comme dans l'ancien instantané public (version publiée uniquement). */
  async publishedBySlug(slug: string, client: Prisma.TransactionClient = this.prisma) {
    const article = await client.article.findFirst({
      where: { slug, status: 'PUBLISHED', versions: { some: { kind: 'PUBLISHED' } } },
      include: { ...articleInclude, versions: { ...articleInclude.versions, where: { kind: 'PUBLISHED' } } },
    });
    return article ? present(article, false) : null;
  }

  async adminDetail(id: string) {
    const article = await this.prisma.article.findUnique({ where: { id }, include: articleInclude });
    if (!article?.versions.length) throw new NotFoundException();
    return present(article, true);
  }

  async publishedOptions() {
    const articles = await this.prisma.article.findMany({
      where: { status: 'PUBLISHED', versions: { some: { kind: 'PUBLISHED' } } },
      select: {
        id: true,
        carouselPosition: true,
        createdAt: true,
        versions: { where: { kind: 'PUBLISHED' }, select: { title: true, editorialDate: true } },
      },
    });
    return articles.sort((a, b) => effectiveArticleDate(b, b.versions[0]).getTime() -
      effectiveArticleDate(a, a.versions[0]).getTime() || a.id.localeCompare(b.id)).map(article => ({
      id: article.id, titre: article.versions[0].title, positionCarrousel: article.carouselPosition,
    }));
  }

  suggested(id: string) {
    return this.prisma.$queryRaw<{
      id: string; slug: string; titre: string; publishedAt: Date; coverMediaId: string | null;
      firstImageMediaId: string | null; categorieIds: string[];
    }[]>`
      WITH source AS (
        SELECT v.id, ${effectiveArticleDateSql} AS date
        FROM articles a JOIN article_versions v ON v.article_id = a.id AND v.kind = 'PUBLISHED'
        WHERE a.id = ${id}::uuid AND a.status = 'PUBLISHED'
      ), matches AS (
        SELECT candidate.version_id, count(*) AS score
        FROM (
          SELECT other.version_id FROM source
          JOIN article_categories own ON own.version_id = source.id
          JOIN article_categories other USING (category_id)
          UNION ALL
          SELECT other.version_id FROM source
          JOIN article_tags own ON own.version_id = source.id
          JOIN article_tags other USING (tag_id)
        ) candidate GROUP BY candidate.version_id
      ), selected AS (
        SELECT a.id, a.slug, v.id AS version_id, v.title AS titre, v.cover_media_id,
          ${effectiveArticleDateSql} AS date, matches.score,
          abs(EXTRACT(EPOCH FROM (${effectiveArticleDateSql} - source.date))) AS distance
        FROM matches CROSS JOIN source
        JOIN article_versions v ON v.id = matches.version_id AND v.kind = 'PUBLISHED'
        JOIN articles a ON a.id = v.article_id AND a.status = 'PUBLISHED'
        WHERE a.id <> ${id}::uuid
        ORDER BY score DESC, distance ASC, a.id ASC LIMIT 4
      )
      SELECT selected.id, selected.slug, selected.titre, selected.date AS "publishedAt",
        selected.cover_media_id AS "coverMediaId", image.media_id AS "firstImageMediaId",
        ARRAY(SELECT link.category_id FROM article_categories link JOIN categories c ON c.id = link.category_id
          WHERE link.version_id = selected.version_id ORDER BY c.name, c.id) AS "categorieIds"
      FROM selected
      LEFT JOIN LATERAL (
        SELECT COALESCE(b.media_id, slide.media_id) AS media_id FROM article_blocks b
        LEFT JOIN LATERAL (
          SELECT media_id FROM article_block_images WHERE block_id = b.id ORDER BY position LIMIT 1
        ) slide ON b.type = 'CAROUSEL'
        WHERE b.version_id = selected.version_id AND
          ((b.type = 'IMAGE' AND b.media_id IS NOT NULL) OR (b.type = 'CAROUSEL' AND slide.media_id IS NOT NULL))
        ORDER BY b.position LIMIT 1
      ) image ON true
      ORDER BY selected.score DESC, selected.distance ASC, selected.id ASC
    `;
  }

  adminPage({ status = 'PUBLISHED', page = 1, limit = 20, category, q }: AdminArticlesQuery) {
    const search = q?.trim();
    // Une ligne par article : la version de travail est prioritaire pour le titre, le filtre et la miniature.
    const source = Prisma.sql`
      FROM articles a
      JOIN LATERAL (
        SELECT id, title, author_name_format, updated_at, editorial_date
        FROM article_versions WHERE article_id = a.id
        ORDER BY (kind = 'WORKING') DESC LIMIT 1
      ) v ON true
      ${search ? Prisma.sql`LEFT JOIN profiles p ON p.user_id = a.user_id` : Prisma.empty}
      WHERE a.status = ${status}::article_status
      ${category ? Prisma.sql`AND EXISTS (
        SELECT 1 FROM article_categories c WHERE c.version_id = v.id AND c.category_id = ${category}::uuid
      )` : Prisma.empty}
      ${search ? Prisma.sql`AND (
        strpos(lower(v.title), lower(${search})) > 0 OR
        strpos(lower(CASE
          WHEN p.id IS NULL THEN 'Utilisateur supprimé'
          WHEN v.author_name_format = 'ADMIN' THEN 'Admin'
          WHEN v.author_name_format = 'INITIAL' THEN
            p.first_name || CASE WHEN trim(p.last_name) = '' THEN '' ELSE ' ' || left(trim(p.last_name), 1) || '.' END
          ELSE p.first_name || ' ' || p.last_name
        END), lower(${search})) > 0
      )` : Prisma.empty}
    `;
    return this.prisma.$transaction(async tx => {
      const counts = await tx.article.groupBy({
        by: ['status'], where: { versions: { some: {} } }, _count: { _all: true },
      });
      const totals = { publie: 0, programme: 0, brouillon: 0, corbeille: 0 };
      for (const count of counts) totals[states[count.status]] = count._count._all;
      const total = search || category
        ? (await tx.$queryRaw<{ count: number }[]>`SELECT count(*)::int AS count ${source}`)[0].count
        : totals[states[status]];
      const pages = Math.ceil(total / limit);
      const current = Math.min(page, Math.max(1, pages));
      if (!total) return { articles: [], totals, total, page: current, limit, pages };

      // Les autres onglets gardent leur tri technique, utile aux brouillons et programmations.
      const order = status === 'PUBLISHED'
        ? Prisma.sql`${effectiveArticleDateSql} DESC, a.id ASC`
        : Prisma.sql`COALESCE(a.published_at, a.scheduled_at, v.updated_at) DESC, a.published_at DESC, a.created_at DESC, a.id ASC`;
      const ids = await tx.$queryRaw<{ id: string; versionId: string }[]>`
        SELECT a.id, v.id AS "versionId" ${source}
        ORDER BY ${order}
        LIMIT ${limit} OFFSET ${(current - 1) * limit}
      `;
      const rows = await tx.article.findMany({
        where: { id: { in: ids.map(row => row.id) } },
        select: {
          id: true, status: true, publishedAt: true, createdAt: true, scheduledAt: true, carouselPosition: true,
          user: articleInclude.user,
          versions: {
            select: {
              id: true, kind: true, title: true, authorNameFormat: true, updatedAt: true, coverMediaId: true, editorialDate: true,
              categories: { ...articleInclude.versions.include.categories, select: { categoryId: true } },
              blocks: {
                where: {
                  versionId: { in: ids.map(row => row.versionId) },
                  OR: [{ type: 'IMAGE', mediaId: { not: null } }, { type: 'CAROUSEL', slides: { some: {} } }],
                },
                orderBy: { position: 'asc' },
                take: 1,
                select: { mediaId: true, slides: { orderBy: { position: 'asc' }, take: 1, select: { mediaId: true } } },
              },
            },
          },
        },
      });
      const byId = new Map(rows.map(row => [row.id, row]));
      const articles = ids.map(({ id, versionId }) => {
        const article = byId.get(id)!;
        const version = article.versions.find(item => item.id === versionId)!;
        const image = version.blocks[0];
        return {
          id, statut: states[article.status], titre: version.title,
          auteurLabel: formatPublicName(article.user?.profile, version.authorNameFormat ?? 'FULL'),
          updatedAt: version.updatedAt, publishedAt: effectiveArticleDate(article, version), programmeAt: article.scheduledAt,
          coverMediaId: version.coverMediaId, firstImageMediaId: image?.mediaId ?? image?.slides[0]?.mediaId ?? null,
          categorieIds: version.categories.map(link => link.categoryId),
          hasPendingVersion: status === 'PUBLISHED' && article.versions.length > 1,
          misEnAvant: article.carouselPosition !== null,
        };
      });
      return { articles, totals, total, page: current, limit, pages };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  create(actor: Principal, dto: ArticleDto) {
    return this.prisma.$transaction(async (tx) => {
      await lockAdmin(tx, this.sessions, actor);
      if (dto.draftId) {
        const previous = await tx.article.findUnique({ where: { id: dto.draftId }, include: articleInclude });
        if (previous) {
          if (previous.userId !== actor.userId || !previous.versions.length) throw new ConflictException();
          return { ...present(previous, true), alreadyCreated: true };
        }
      }
      await this.verifyMedia(tx, dto);
      const profile = await tx.profile.findUniqueOrThrow({ where: { userId: actor.userId }, select: { publicNameFormat: true } });
      const versionData = await this.versionData(tx, dto, dto.authorNameFormat ?? profile.publicNameFormat);
      const article = await tx.article.create({
        data: {
          id: dto.draftId,
          slug: contentSlug(dto.titre),
          userId: actor.userId,
          versions: { create: {
            kind: 'WORKING', ...versionData, editorialDate: editorialDate(dto.editorialDate, null),
            ...(dto.trail ? { trail: { create: await this.trails.data(tx, dto.trail) } } : {}),
          } },
        },
        include: articleInclude,
      });
      await contentLog(
        tx,
        actor.userId,
        'ARTICLE',
        article.id,
        'CREATE',
        'Brouillon créé.',
      );
      return present(article, true);
    });
  }

  update(actor: Principal, id: string, dto: ArticleDto) {
    return this.change(actor, id, dto.expectedRevision, async (tx, article) => {
      if (article.status === 'TRASHED') throw new ConflictException();
      await this.verifyMedia(tx, dto);
      const working = article.versions.find(
        (version) => version.kind === 'WORKING',
      );
      const previous = working ?? article.versions.find(version => version.kind === 'PUBLISHED');
      const dateExisted = previous?.editorialDate ?? null;
      const date = editorialDate(dto.editorialDate, dateExisted);
      const versionData = {
        ...await this.versionData(tx, dto, dto.authorNameFormat ?? previous?.authorNameFormat ?? 'FULL'),
        editorialDate: date === dateExisted ? undefined : date,
      };
      if (working) {
        await tx.articleBlock.deleteMany({ where: { versionId: working.id } });
        await tx.articleCategory.deleteMany({
          where: { versionId: working.id },
        });
        await tx.articleTag.deleteMany({ where: { versionId: working.id } });
        await tx.articleVersion.update({
          where: { id: working.id },
          data: versionData,
        });
        if (dto.trail !== undefined) await this.saveTrail(tx, working.id, dto.trail);
      } else {
        const version = await tx.articleVersion.create({
          data: { articleId: id, kind: 'WORKING', ...versionData },
        });
        // Copier en SQL préserve les microsecondes historiques que Date ne représente pas.
        if (date && date === dateExisted && previous) {
          await tx.$executeRaw`
            UPDATE article_versions target SET editorial_date = original.editorial_date
            FROM article_versions original WHERE target.id = ${version.id}::uuid AND original.id = ${previous.id}::uuid
          `;
        }
        if (dto.trail !== undefined) await this.saveTrail(tx, version.id, dto.trail);
        else await this.copyTrail(tx, article, version.id);
      }
      // Un article déjà programmé doit rester publiable après chaque modification.
      if (article.status === 'SCHEDULED')
        this.validateVersion(
          (await this.find(tx, id)).versions.find((v) => v.kind === 'WORKING'),
        );
      await contentLog(
        tx,
        actor.userId,
        'ARTICLE',
        id,
        'UPDATE',
        'Version de travail enregistrée.',
      );
    });
  }

  updateCarousel(actor: Principal, articleIds: string[], displaySeconds?: number) {
    return this.prisma.$transaction(async (tx) => {
      await lockAdmin(tx, this.sessions, actor);
      // Sérialiser les remplacements de sélection, y compris lorsque la liste est vide.
      await lockAdvisory(tx, 'carouselSelection');
      if (displaySeconds !== undefined)
        await lockAdvisory(tx, 'homeBanner');
      const selected = articleIds.length
        ? Prisma.sql`OR id IN (${Prisma.join(articleIds.map((id) => Prisma.sql`${id}::uuid`))})`
        : Prisma.empty;
      await tx.$queryRaw`
        SELECT id FROM articles
        WHERE carousel_position IS NOT NULL ${selected}
        ORDER BY id FOR UPDATE
      `;
      const eligible = await tx.article.count({
        where: { id: { in: articleIds }, status: 'PUBLISHED' },
      });
      if (eligible !== articleIds.length) throw new ConflictException();
      if (displaySeconds !== undefined) {
        await tx.homeBanner.upsert({
          where: { id: 1 },
          create: { ...initialHomeBanner, featuredSeconds: displaySeconds },
          update: { featuredSeconds: displaySeconds },
        });
        await contentLog(tx, actor.userId, 'HOME_BANNER', null, 'UPDATE', 'Durée des articles à la une enregistrée.');
      }

      const previous = await tx.article.findMany({
        where: { carouselPosition: { not: null } },
        orderBy: { carouselPosition: 'asc' },
        select: { id: true, carouselPosition: true },
      });
      const positions = new Map(articleIds.map((id, index) => [id, index + 1]));
      const changed = new Set(
        previous
          .filter((entry) => positions.get(entry.id) !== entry.carouselPosition)
          .map((entry) => entry.id),
      );
      for (const id of articleIds) {
        if (!previous.some((entry) => entry.id === id)) changed.add(id);
      }
      if (!changed.size) return;

      // Libérer les places avant de les permuter sous la contrainte d’unicité.
      await tx.article.updateMany({
        where: { id: { in: [...changed] }, carouselPosition: { not: null } },
        data: { carouselPosition: null },
      });
      for (const id of changed) {
        const carouselPosition = positions.get(id);
        if (carouselPosition !== undefined) {
          await tx.article.update({
            where: { id },
            data: { carouselPosition },
          });
        }
        await contentLog(
          tx,
          actor.userId,
          'ARTICLE',
          id,
          'UPDATE',
          'Sélection du carrousel modifiée.',
        );
      }
    });
  }

  action(actor: Principal, id: string, dto: ArticleActionDto) {
    return this.change(actor, id, dto.expectedRevision, async (tx, article) => {
      const working = article.versions.find(
        (version) => version.kind === 'WORKING',
      );
      const published = article.versions.find(
        (version) => version.kind === 'PUBLISHED',
      );
      const update = (status: ArticleStatus) =>
        tx.article.update({
          where: { id },
          data: { status, scheduledAt: null, carouselPosition: null },
        });
      const log = (
        action: Prisma.ActivityLogUncheckedCreateInput['action'],
        description: string,
      ) => contentLog(tx, actor.userId, 'ARTICLE', id, action, description);
      switch (dto.action) {
        case 'publish':
          if (
            article.status === 'TRASHED' ||
            (article.status === 'PUBLISHED' && !working)
          )
            throw new ConflictException();
          await this.promote(tx, article, actor.userId);
          break;
        case 'schedule': {
          if (!['DRAFT', 'SCHEDULED'].includes(article.status))
            throw new ConflictException();
          const at = new Date(dto.at!);
          if (
            !Number.isFinite(at.getTime()) ||
            at <= new Date() ||
            !/(?:Z|[+-]\d\d:\d\d)$/i.test(dto.at!)
          ) {
            throw new ContentInputError('Choisissez une date et une heure de publication futures.');
          }
          this.validateVersion(working ?? published);
          await tx.article.update({
            where: { id },
            data: { status: 'SCHEDULED', scheduledAt: at },
          });
          await log('SCHEDULE', 'Publication programmée.');
          break;
        }
        case 'cancel-schedule':
          if (article.status !== 'SCHEDULED') throw new ConflictException();
          await update('DRAFT');
          await log('CANCEL_SCHEDULE', 'Programmation annulée.');
          break;
        case 'unpublish':
          if (article.status !== 'PUBLISHED') throw new ConflictException();
          await tx.article.update({
            where: { id },
            data: {
              status: 'DRAFT',
              publishedAt: null,
              carouselPosition: null,
            },
          });
          await log('UNPUBLISH', 'Article retiré de la publication.');
          break;
        case 'discard-work':
          if (
            article.status !== 'PUBLISHED' ||
            !working ||
            !published ||
            !dto.confirmed
          )
            throw new ConflictException();
          await tx.articleVersion.delete({ where: { id: working.id } });
          await log('UPDATE', 'Version de travail abandonnée.');
          break;
        case 'trash':
          if (
            article.status === 'TRASHED' ||
            (article.status === 'SCHEDULED' && !dto.confirmed)
          )
            throw new ConflictException();
          await update('TRASHED');
          await log('TRASH', 'Article placé dans la corbeille.');
          break;
        case 'restore-draft':
        case 'restore-published':
          if (article.status !== 'TRASHED') throw new ConflictException();
          if (dto.action === 'restore-draft') await update('DRAFT');
          else if (!published)
            await this.promote(tx, article, actor.userId, new Date());
          else
            await tx.article.update({
              where: { id },
              data: {
                status: 'PUBLISHED',
                scheduledAt: null,
                publishedAt: new Date(),
              },
            });
          await log('RESTORE', 'Article restauré.');
          break;
        case 'delete':
          if (article.status !== 'TRASHED' || !dto.confirmed)
            throw new ConflictException();
          await tx.article.delete({ where: { id } });
          await log('DELETE', 'Article supprimé définitivement.');
          return true;
      }
    });
  }

  private async change(
    actor: Principal,
    id: string,
    expectedRevision: string | undefined,
    change: (
      tx: Prisma.TransactionClient,
      article: StoredArticle,
    ) => Promise<true | void>,
  ) {
    return this.prisma.$transaction(async (tx) => {
      // Ordre : administrateur, puis article. La ligne est verrouillée AVANT d'être lue : deux actions
      // simultanées (deux publications, publication et corbeille…) s'enchaînent et la seconde décide sur
      // l'état laissé par la première. L'ordonnanceur, lui, saute une ligne verrouillée (SKIP LOCKED).
      await lockAdmin(tx, this.sessions, actor);
      await tx.$queryRaw`SELECT id FROM articles WHERE id = ${id}::uuid FOR UPDATE`;
      const article = await this.find(tx, id);
      if (expectedRevision && expectedRevision !== articleRevision(article)) throw new ConflictException();
      if (await change(tx, article)) return { deleted: true };
      return present(await this.find(tx, id), true);
    });
  }

  private async find(tx: Prisma.TransactionClient, id: string) {
    const article = await tx.article.findUnique({
      where: { id },
      include: articleInclude,
    });
    if (!article) throw new NotFoundException();
    return article;
  }

  private async versionData(tx: Prisma.TransactionClient, dto: ArticleDto, authorNameFormat: PublicNameFormat) {
    const previews = new Map<string, Awaited<ReturnType<TrailsService['blockPreview']>>>();
    const ids = new Set(dto.blocks.flatMap(block => block.type === 'randonnee' && block.mediaId ? [block.mediaId] : []));
    for (const id of [...ids].sort()) previews.set(id, await this.trails.blockPreview(tx, id));
    const blocks = dto.blocks.map((block, position) => {
      const format = block.format && articleFormatting(block.format, block.type, position);
      if (block.type === 'localisation' || block.type === 'randonnee')
        return mapBlockInput(block, position, previews.get(block.mediaId ?? '') ?? null);
      if (block.type === 'carrousel') return carouselBlockInput(block, position);
      if (block.type === 'document' && block.document) {
        const { title, description, items } = block.document;
        return { type: 'DOCUMENT' as const, position, data: { title: title?.trim() ?? '', description: description?.trim() ?? '' },
          documents: { create: items.map((item, index) => ({
            document: { connect: { mediaId: item.mediaId } }, position: index,
            title: item.title?.trim() || null, description: item.description?.trim() || null,
          })) } };
      }
      if (block.type === 'pdf') {
        const text = block.text?.trim();
        const display = block.pdf?.display ?? true;
        const download = block.pdf?.download ?? true;
        if (!block.mediaId || !text || Array.from(text).length > 255 || (!display && !download))
          throw new ContentInputError(`Bloc ${position + 1} : choisissez un PDF, donnez-lui un titre de 255 caractères maximum et activez au moins un accès.`);
        return {
          type: 'PDF' as const, position, mediaId: block.mediaId,
          data: { text, pdf: { display, download, description: block.pdf?.description?.trim() ?? '',
            ...(block.pdf?.presentation ? { presentation: block.pdf.presentation } : {}) } },
        };
      }
      const input = blockInput(block, position);
      if (!format) return input;
      // Le texte simple utilisé par la recherche et les extraits est dérivé à la lecture.
      const baseData: Prisma.InputJsonObject = input.data;
      const { text, items, ...data } = baseData;
      return { ...input, data: {
        ...data,
        ...(format.richText === undefined && text !== undefined && { text }),
        ...(format.richItems === undefined && items !== undefined && { items }),
        format,
      } };
    });
    return {
      title: dto.titre.trim(),
      authorNameFormat,
      coverMediaId: dto.coverMediaId,
      blocks: { create: blocks },
      categories: {
        create: dto.categorieIds.map((categoryId) => ({ categoryId })),
      },
      tags: { create: dto.tagIds.map((tagId) => ({ tagId })) },
    };
  }

  private async verifyMedia(tx: Prisma.TransactionClient, dto: ArticleDto) {
    const ids = [
      ...new Set(
        [dto.coverMediaId, ...dto.blocks.flatMap(block => {
          if (block.type === 'carrousel') return (block.slides ?? []).map(slide => slide.mediaId);
          return block.type === 'randonnee' || block.type === 'pdf' || block.type === 'document' ? [] : [block.mediaId];
        })].filter(
          (id): id is string => Boolean(id),
        ),
      ),
    ];
    if (
      ids.length !==
      (await tx.media.count({
        where: {
          id: { in: ids },
          type: 'IMAGE',
          path: { startsWith: 'content/' },
        },
      }))
    ) {
      throw new ContentInputError('Une image sélectionnée est indisponible. Remplacez-la ou retirez-la.');
    }
    const pdfIds = [...new Set(dto.blocks.flatMap(block => block.type === 'pdf' && block.mediaId ? [block.mediaId] : []))];
    if (pdfIds.length && pdfIds.length !== await tx.media.count({
      where: { id: { in: pdfIds }, type: 'PDF', format: 'PDF', path: { startsWith: 'content/' } },
    })) throw new ContentInputError('Un document PDF sélectionné est indisponible. Remplacez-le ou retirez son bloc.');
    const documentIds = [...new Set(dto.blocks.flatMap(block =>
      block.type === 'document' ? block.document?.items.map(item => item.mediaId) ?? [] : [],
    ))].sort();
    if (documentIds.length) {
      // Même ordre de verrouillage que les suppressions et déplacements, puis vérification du média accepté.
      await tx.$queryRaw`SELECT id FROM media WHERE id IN (${Prisma.join(documentIds.map(id => Prisma.sql`${id}::uuid`))}) ORDER BY id FOR KEY SHARE`;
      if (documentIds.length !== await tx.media.count({ where: { ...documentLibrary, id: { in: documentIds } } }))
        throw new ContentInputError('Un document sélectionné est indisponible. Remplacez-le ou retirez-le.');
    }
  }

  private validateVersion(version?: Version) {
    if (!version) throw new ContentInputError('Enregistrez une version de l’article avant de le publier.');
    if (!version.title.trim()) throw new ContentInputError('Renseignez le titre de l’article.');
    for (const block of version.blocks) {
      const mapBlock = storedMapBlock(block.type, block.data);
      if (mapBlock?.kind === 'randonnee' && (!mapBlock.trail.name || !mapBlock.trail.gpxMediaId || !mapBlock.trail.mapPreview))
        throw new ContentInputError(`Bloc ${block.position + 1} : renseignez le nom du parcours et choisissez son GPX.`);
      if (mapBlock?.kind === 'localisation' && (mapBlock.location.latitude == null || mapBlock.location.longitude == null))
        throw new ContentInputError(`Bloc ${block.position + 1} : placez le marqueur en recherchant l’adresse ou en saisissant les coordonnées.`);
      const data = block.data as { url?: string };
      if (block.type === 'CAROUSEL' && block.slides.length < 2)
        throw new ContentInputError(`Bloc ${block.position + 1} : ajoutez au moins deux images au carrousel.`);
      if (block.type === 'DOCUMENT' && (!block.documents.length || block.documents.some(item => item.document.blockedAt)))
        throw new ContentInputError(`Bloc ${block.position + 1} : sélectionnez au moins un document autorisé et retirez les documents bloqués.`);
      if (block.type === 'YOUTUBE' && !data.url?.trim())
        throw new ContentInputError(`Bloc ${block.position + 1} : renseignez l’adresse de la vidéo YouTube.`);
      if (block.type === 'LINK' && !data.url?.trim())
        throw new ContentInputError(`Bloc ${block.position + 1} : renseignez l’adresse du lien.`);
    }
  }

  private async promote(
    tx: Prisma.TransactionClient,
    article: StoredArticle,
    actor: string | null,
    date = article.publishedAt ?? new Date(),
  ) {
    const working = article.versions.find(
      (version) => version.kind === 'WORKING',
    );
    const previous = article.versions.find(
      (version) => version.kind === 'PUBLISHED',
    );
    this.validateVersion(working ?? previous);
    // Un article a au plus une version PUBLISHED et une version WORKING (unicité article_id + kind).
    // Publier la version de travail : supprimer l'ancienne version publique, puis renommer la version de
    // travail. Entre les deux instructions, l'article n'a plus de version publique : la contrainte différée
    // articles_version_publique_obligatoire ne vérifie cet invariant qu'au COMMIT, d'où cet ordre possible.
    if (working) {
      if (previous)
        await tx.articleVersion.delete({ where: { id: previous.id } });
      await tx.articleVersion.update({
        where: { id: working.id },
        data: { kind: 'PUBLISHED' },
      });
    }
    await tx.article.update({
      where: { id: article.id },
      data: { status: 'PUBLISHED', scheduledAt: null, publishedAt: date },
    });
    await contentLog(
      tx,
      actor,
      'ARTICLE',
      article.id,
      'PUBLISH',
      actor ? 'Article publié.' : 'Publication programmée exécutée.',
    );
  }

  private async saveTrail(tx: Prisma.TransactionClient, versionId: string, trail: TrailDto | null) {
    if (trail === null) {
      await tx.trail.deleteMany({ where: { versionId } });
    } else {
      const data = await this.trails.data(tx, trail);
      await tx.trail.upsert({ where: { versionId }, create: { versionId, ...data }, update: data });
    }
  }

  private async copyTrail(
    tx: Prisma.TransactionClient,
    article: StoredArticle,
    versionId: string,
  ) {
    const trail = article.versions.find(
      (version) => version.kind === 'PUBLISHED',
    )?.trail;
    if (!trail) return;
    const {
      name,
      description,
      distance,
      elevationGain,
      elevationLoss,
      duration,
      difficulty,
      gpxMediaId,
      mapPreview,
    } = trail;
    await tx.trail.create({
      data: {
        versionId,
        name,
        description,
        distance,
        elevationGain,
        elevationLoss,
        duration,
        difficulty,
        gpxMediaId,
        mapPreview: mapPreview as Prisma.InputJsonValue,
      },
    });
  }

  private async publishDue() {
    const due = await this.prisma.article.findMany({
      where: { status: 'SCHEDULED', scheduledAt: { lte: new Date() } },
      select: { id: true, scheduledAt: true },
      take: 25,
      orderBy: { scheduledAt: 'asc' },
    });
    // Un article retiré, reprogrammé ou supprimé entre deux passages n'a plus d'échec en cours.
    for (const id of this.publishFailures.keys())
      if (!due.some(article => article.id === id)) this.publishFailures.delete(id);
    for (const { id, scheduledAt } of due) {
      try {
        await this.prisma.$transaction(async (tx) => {
          const locked = await tx.$queryRaw<{ id: string }[]>`
            SELECT id FROM articles WHERE id = ${id}::uuid AND status = 'SCHEDULED'
            AND scheduled_at <= statement_timestamp() FOR UPDATE SKIP LOCKED
          `;
          if (locked.length)
            await this.promote(tx, await this.find(tx, id), null, new Date());
        });
        const attempts = this.publishFailures.get(id);
        if (attempts) {
          this.publishFailures.delete(id);
          this.logger.log({ message: 'Publication programmée rétablie.', articleId: id, failedAttempts: attempts });
        }
      } catch (error) {
        const attempts = (this.publishFailures.get(id) ?? 0) + 1;
        this.publishFailures.set(id, attempts);
        // Tentatives 1, 2, 4, 8… : l'ordonnanceur repasse toutes les 5 s sans saturer le journal.
        if ((attempts & (attempts - 1)) === 0)
          this.logger.warn({
            message: 'Une publication programmée n’a pas abouti. Nouvelle tentative automatique.',
            articleId: id,
            scheduledAt: scheduledAt?.toISOString(),
            failedAt: new Date().toISOString(),
            errorType: publishErrorType(error),
            attempts,
          });
      }
    }
  }
}

/** Type d'erreur sans message : un message Prisma ou de validation peut contenir des données d'article. */
function publishErrorType(error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError) return `Prisma ${error.code}`;
  if (error instanceof Error && /^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(error.constructor.name)) return error.constructor.name;
  return 'Erreur inconnue';
}
