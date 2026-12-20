import { randomUUID } from 'node:crypto';
import { mkdir, unlink } from 'node:fs/promises';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import sharp from 'sharp';
import type { Sharp } from 'sharp';
import { Prisma } from '../../generated/prisma/client.js';
import type { Media } from '../../generated/prisma/client.js';
import { SessionService } from '../auth/session.service.js';
import type { Principal } from '../auth/session.service.js';
import { containsText } from '../pagination.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { pdfMaxBytes } from '../config/runtime.module.js';
import { openStoredFile, readStoredFile, writeStoredFileDurably } from '../stored-file.js';
import { contentStorageDirectory, storedFilePath } from '../storage-paths.js';
import type {
  MediaDto,
  MediaClassificationDto,
  MediaFolderDto,
  MediaLibraryQuery,
  MoveMediaDto,
  NamedDto,
} from './content.dto.js';
import { MediaInUseError } from './content-input.error.js';
import { lockAdmin } from '../auth/admin-lock.js';
import { contentLog, lockMediaFolder } from './content.shared.js';
import type { BlockOwner } from './content.shared.js';
import { imageLimits, imageRejections, openImageInput, processImage, verifyAnimation } from '../image-input.js';
import { pdfDisposition, validatePdfUpload } from './pdf-document.js';
import type { PdfUpload } from './pdf-document.js';
import { pdfPageCount, renderPdfPage } from './pdf-render.js';
import { animatedImagePaths, forgetAnimatedImage } from './animated-image.js';
import { imageSizes, imageVariant, prefersOriginal, rememberImageSize, removeImageVariants, variantTarget } from './image-variants.js';
import type { ImageSize, VariantWidth } from './image-variants.js';
import { gpxAssociationUsage, gpxBlockUsage, gpxLibrary, gpxPath } from './trails.js';
import { documentListItem, documentMediaLibrary, resolveDocumentPath } from './documents.service.js';
import { assertFolderNameFree, assertMediaNameFree, folderDeletionConflict, folderDeletionConflicts, folderNameConflict,
  folderNameIndex, mediaNameConflict, mediaNameIndex, moveConflict, moveConflicts, violatesIndex } from './media-names.js';
import type { DocumentMedia } from '../../generated/prisma/client.js';

const library = {
  type: 'IMAGE',
  path: { startsWith: 'content/' },
} satisfies Prisma.MediaWhereInput;
const published = {
  kind: 'PUBLISHED',
  article: { status: 'PUBLISHED' },
} satisfies Prisma.ArticleVersionWhereInput;
const publiclyUsed = {
  // Les blocs de la page Association sont directement publiés à l’enregistrement.
  OR: [
    { articleCovers: { some: published } },
    { articleBlocks: { some: { version: published } } },
    { articleBlockImages: { some: { block: { version: published } } } },
    { categoryVisuals: { some: { articles: { some: { version: published } } } } },
    { categoryDefaultCovers: { some: { articles: { some: { version: published } } } } },
    { associationBlocks: { some: {} } },
    { associationBlockImages: { some: {} } },
    { homeBannerImages: { some: {} } },
    { defaultArticleCoverBanners: { some: {} } },
  ],
} satisfies Prisma.MediaWhereInput;
/** Images visibles publiquement (commande de maintenance des déclinaisons). */
export const publicImages = { ...library, ...publiclyUsed } satisfies Prisma.MediaWhereInput;
const adminUsed = {
  OR: [
    { articleCovers: { some: {} } },
    { articleBlocks: { some: {} } },
    { articleBlockImages: { some: {} } },
    { categoryVisuals: { some: {} } },
    { categoryDefaultCovers: { some: {} } },
    { associationBlocks: { some: {} } },
    { associationBlockImages: { some: {} } },
    { homeBannerImages: { some: {} } },
    { defaultArticleCoverBanners: { some: {} } },
  ],
} satisfies Prisma.MediaWhereInput;
const pdfLibrary = { type: 'PDF', path: { startsWith: 'content/' } } satisfies Prisma.MediaWhereInput;
const libraryByType = { IMAGE: { ...library, previewOfId: null }, GPX: gpxLibrary, PDF: pdfLibrary, DOCUMENT: documentMediaLibrary };
export const libraryTypes = Object.values(libraryByType);
// Version, titre et statut de l'article : la médiathèque liste chaque article une fois, avec un lien vers son éditeur.
const usageVersion = {
  select: { articleId: true, title: true, kind: true, article: { select: { status: true, _count: { select: { versions: true } } } } },
} as const;
const articleUsage = {
  articleCovers: usageVersion,
  articleBlocks: { select: { version: usageVersion } },
  articleBlockImages: { select: { block: { select: { version: usageVersion } } } },
} satisfies Prisma.MediaInclude;
const articleStatusLabels = { DRAFT: 'brouillon', SCHEDULED: 'programme', PUBLISHED: 'publie', TRASHED: 'corbeille' } as const;
type UsageVersion = Prisma.ArticleVersionGetPayload<typeof usageVersion>;

/**
 * Articles utilisant un média, une entrée par article même si plusieurs blocs ou ses deux versions le
 * référencent. Le titre de la version de travail est prioritaire (celui que montre l'éditeur).
 */
function usageArticles(versions: UsageVersion[]) {
  // `brouillonEnCours` : l'article a deux versions ; une référence de la seule version publiée disparaîtra
  // à la prochaine publication et n'est pas modifiable dans l'éditeur (qui montre la version de travail).
  const articles = new Map<string, { id: string; titre: string; statut: string; versions: ('travail' | 'publiee')[]; brouillonEnCours: boolean }>();
  for (const version of [...versions].sort((a, b) => Number(b.kind === 'WORKING') - Number(a.kind === 'WORKING'))) {
    const entry = articles.get(version.articleId)
      ?? { id: version.articleId, titre: version.title, statut: articleStatusLabels[version.article.status], versions: [],
        brouillonEnCours: version.article._count.versions > 1 };
    const kind = version.kind === 'WORKING' ? 'travail' : 'publiee';
    if (!entry.versions.includes(kind)) entry.versions.push(kind);
    articles.set(version.articleId, entry);
  }
  return [...articles.values()].sort((a, b) => a.titre.localeCompare(b.titre, 'fr') || a.id.localeCompare(b.id));
}
type LibraryMedia = Omit<Media, 'gpxElevations'> & { document?: Pick<DocumentMedia, 'extension' | 'previewStatus' | 'blockedAt'> | null };
const pageSize = 24;
// Miniatures récemment générées, réutilisées tant que la version du média (updatedAt) ne change pas.
const thumbnailCacheEntries = 256;
// Pages de PDF converties gardées en mémoire : 32 Mio, soit environ 300 pages de texte en définition standard.
const pdfPageCacheBytes = 32 * 1024 * 1024;
const pdfPageCountEntries = 2_000;
const sortOrder = {
  name: { name: 'asc' },
  date: { createdAt: 'desc' },
  size: { sizeBytes: 'desc' },
} satisfies Record<string, Prisma.MediaOrderByWithRelationInput>;
const formats = {
  jpeg: { db: 'JPEG', display: 'JPG', mime: 'image/jpeg' },
  png: { db: 'PNG', display: 'PNG', mime: 'image/png' },
  webp: { db: 'WEBP', display: 'WebP', mime: 'image/webp' },
} as const;
/**
 * Format importé → format stocké et réglages d'encodage. Seuls JPEG, PNG et WebP sont stockés :
 * AVIF et GIF sont convertis, ce qui évite toute évolution de l'énumération MediaFormat.
 * Les qualités sont des paramètres d'encodage, pas un pourcentage de fidélité visuelle.
 */
const libraryEncodings = {
  jpeg: { stored: 'jpeg', encode: image => image.jpeg({ quality: 85 }) },
  // Niveau de compression par défaut de Sharp, explicité : le PNG reste sans perte.
  png: { stored: 'png', encode: image => image.png({ compressionLevel: 6 }) },
  webp: { stored: 'webp', encode: image => image.webp({ quality: 85 }) },
  avif: { stored: 'webp', encode: image => image.webp({ quality: 85 }) },
  // Un GIF fixe est limité à 256 couleurs : le WebP sans perte le reproduit à l'identique.
  gif: { stored: 'webp', encode: image => image.webp({ lossless: true }) },
} satisfies Record<string, { stored: keyof typeof formats; encode: (image: Sharp) => Sharp }>;

@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);
  private readonly previews = new Map<string, Promise<ReturnType<MediaService['present']>>>();
  // Les clés contiennent la version du média : un remplacement rend l'ancienne entrée inaccessible.
  private readonly thumbnails = new Map<string, Buffer>();
  // Pages de PDF déjà converties et nombres de pages, par clé de fichier (immuable).
  private readonly pdfPages = new Map<string, Buffer>();
  private pdfPagesBytes = 0;
  private readonly pdfRenders = new Map<string, Promise<Buffer>>();
  private readonly pdfPageCounts = new Map<string, number>();
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
  ) {}

  /** Images utilisées par un contenu, pour l'instantané d'administration. */
  async list(db: Prisma.TransactionClient) {
    const items = await db.media.findMany({
      omit: { gpxElevations: true },
      // L’instantané de contenu ne transporte que les références utiles au rendu.
      where: { ...library, ...adminUsed },
    });
    const [animated, sizes] = await Promise.all([animatedImagePaths(items), imageSizes(items)]);
    return items.map((item) => this.present(item, true, animated.has(item.path), sizes.get(item.path)));
  }

  async browse(query: MediaLibraryQuery) {
    const page = query.page ?? 1;
    const search = query.q?.trim();
    const matches = containsText(search ?? '');
    const where: Prisma.MediaWhereInput = {
      AND: [
        {
          OR: query.type === 'VISUAL' ? [libraryByType.IMAGE, pdfLibrary] : query.type ? [libraryByType[query.type]] : libraryTypes,
        },
        ...(search ? [{ OR: [
          { name: matches }, { altText: matches }, { originalName: matches },
          { categories: { some: { name: matches } } }, { tags: { some: { name: matches } } },
        ] }] : []),
        ...(query.category ? [{ categories: { some: { id: query.category } } }] : []),
        ...(query.tag ? [{ tags: { some: { id: query.tag } } }] : []),
        ...(query.exclude ? [{ id: { not: query.exclude } }] : []),
        ...(query.folder
          ? [{ folderId: query.folder === 'unfiled' ? null : query.folder }]
          : []),
      ],
    };
    return this.prisma.$transaction(
      async (tx) => {
        const total = await tx.media.count({ where });
        const items = await tx.media.findMany({
          omit: { gpxElevations: true },
          include: { document: { select: { extension: true, previewStatus: true, blockedAt: true } } },
          where,
          orderBy: [sortOrder[query.sort ?? 'date'], { id: 'asc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        });
        return { total, items };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    ).then(async ({ total, items }) => {
      // Lecture des en-têtes de fichiers après la transaction, pour ne pas la prolonger.
      const [animated, sizes] = await Promise.all([animatedImagePaths(items), imageSizes(items)]);
      return {
        total,
        pageSize,
        pdfMaxBytes,
        items: items.map((item) => this.presentLibraryItem(item, animated.has(item.path), sizes.get(item.path))),
      };
    });
  }

  async details(id: string) {
    const item = await this.prisma.media.findFirst({
      where: { id, OR: libraryTypes },
      omit: { gpxElevations: true },
      include: {
        document: { select: { extension: true, previewStatus: true, blockedAt: true,
          blocks: { select: { block: { select: { version: usageVersion } } } },
          _count: { select: { associationBlocks: true } } } },
        categories: { select: { id: true } },
        tags: { select: { id: true } },
        _count: {
          select: { profiles: true, associationBlocks: true, associationBlockImages: true, homeBannerImages: true, defaultArticleCoverBanners: true, trails: true },
        },
        ...articleUsage,
        preview: { select: { ...articleUsage, _count: { select: { profiles: true, associationBlocks: true, associationBlockImages: true } }, categoryVisuals: { select: { name: true } } } },
        categoryVisuals: { select: { name: true }, orderBy: { name: 'asc' } },
        categoryDefaultCovers: { select: { name: true }, orderBy: { name: 'asc' } },
      },
    });
    if (!item) throw new NotFoundException();
    const references = item.preview ? [item, item.preview] : [item];
    const versions = references.flatMap(source => [
      ...source.articleCovers, ...source.articleBlocks.map(block => block.version),
      ...source.articleBlockImages.map(({ block }) => block.version),
    ]).concat(item.document?.blocks.map(({ block }) => block.version) ?? []);
    // Dimensions affichées (orientation appliquée), lues dans l'en-tête du fichier.
    const size = (await imageSizes([item])).get(item.path);
    const trails =
      item.type === 'GPX'
        ? item._count.trails + (await gpxBlockUsage(this.prisma, id))
        : 0;
    // Page Association : bloc Image ou PDF, image de carrousel (ou son aperçu), bloc documentaire ou GPX.
    const association = [item._count, item.preview?._count].some(count => count && (count.associationBlocks || count.associationBlockImages))
      || Boolean(item.document?._count.associationBlocks)
      || (item.type === 'GPX' && (await gpxAssociationUsage(this.prisma, id)) > 0);
    return {
      ...this.presentLibraryItem(item, (await animatedImagePaths([item])).has(item.path), size),
      categorieIds: item.categories.map(category => category.id),
      tagIds: item.tags.map(tag => tag.id),
      largeur: size?.width ?? 0,
      hauteur: size?.height ?? 0,
      usage: {
        articles: usageArticles(versions),
        avatars: item._count.profiles + (item.preview?._count.profiles ?? 0),
        association,
        homeBanner: Boolean(item._count.homeBannerImages),
        defaultArticleCover: Boolean(item._count.defaultArticleCoverBanners),
        trails,
        categoryVisuals: references.flatMap(source => source.categoryVisuals.map(category => category.name)),
        categoryDefaultCovers: item.categoryDefaultCovers.map(category => category.name),
      },
    };
  }

  classify(actor: Principal, id: string, dto: MediaClassificationDto) {
    return this.prisma.$transaction(async tx => {
      await lockAdmin(tx, this.sessions, actor);
      await this.lock(tx, id, true);
      const categories = dto.categorieIds.map(id => ({ id }));
      const tags = dto.tagIds.map(id => ({ id }));
      if (await tx.category.count({ where: { id: { in: dto.categorieIds } } }) !== categories.length ||
          await tx.tag.count({ where: { id: { in: dto.tagIds } } }) !== tags.length)
        throw new BadRequestException();
      await tx.media.update({
        where: { id },
        data: { categories: { set: categories }, tags: { set: tags } },
      });
      await contentLog(tx, actor.userId, 'MEDIA', id, 'UPDATE', 'Catégories et tags du média mis à jour.');
    });
  }

  folders() {
    return this.prisma.mediaFolder.findMany({
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  }

  createFolder(actor: Principal, dto: MediaFolderDto) {
    const name = dto.nom.trim();
    if (!name) throw new BadRequestException('Saisissez un nom de dossier.');
    return this.prisma.$transaction(async (tx) => {
      await lockAdmin(tx, this.sessions, actor);
      await lockMediaFolder(tx, dto.parentId);
      await assertFolderNameFree(tx, name, dto.parentId);
      return tx.mediaFolder.create({ data: { name, parentId: dto.parentId } });
    }).catch(async (error: unknown) => {
      // Création concurrente du même nom : l'index unique tranche après le contrôle préalable.
      throw violatesIndex(error, folderNameIndex) ? await folderNameConflict(this.prisma, name, dto.parentId) : error;
    });
  }

  renameFolder(actor: Principal, id: string, dto: NamedDto) {
    const name = dto.nom.trim();
    if (!name) throw new BadRequestException('Saisissez un nom de dossier.');
    let parentId: string | null = null;
    return this.prisma.$transaction(async (tx) => {
      await lockAdmin(tx, this.sessions, actor);
      await lockMediaFolder(tx, id);
      parentId = (await tx.mediaFolder.findUniqueOrThrow({ where: { id }, select: { parentId: true } })).parentId;
      // Le dossier lui-même est exclu : un simple changement de casse reste possible.
      await assertFolderNameFree(tx, name, parentId, id);
      await tx.mediaFolder.update({ where: { id }, data: { name } });
    }).catch(async (error: unknown) => {
      throw violatesIndex(error, folderNameIndex) ? await folderNameConflict(this.prisma, name, parentId) : error;
    });
  }

  deleteFolder(actor: Principal, id: string, confirmed: boolean) {
    if (!confirmed)
      throw new BadRequestException('Confirmez la suppression du dossier.');
    return this.prisma.$transaction(async (tx) => {
      await lockAdmin(tx, this.sessions, actor);
      // Verrou exclusif : attend les imports et déplacements en cours vers ce dossier (FOR KEY SHARE des clés
      // étrangères) et bloque les suivants, pour que le contrôle ci-dessous porte sur son contenu définitif.
      const folder = await tx.$queryRaw<unknown[]>`SELECT id FROM media_folders WHERE id = ${id}::uuid FOR UPDATE`;
      if (!folder.length)
        throw new NotFoundException('Ce dossier n’existe plus.');
      // Les deux clés étrangères replacent les éléments directs à la racine : refus complet si un nom y est déjà pris.
      const conflicts = await folderDeletionConflicts(tx, id);
      if (conflicts.media.length || conflicts.folders.length) throw folderDeletionConflict(conflicts);
      await tx.mediaFolder.delete({ where: { id } });
    }).catch(async (error: unknown) => {
      // Nom pris à la racine entre le contrôle et la suppression : la transaction est annulée en entier.
      if (!violatesIndex(error, mediaNameIndex) && !violatesIndex(error, folderNameIndex)) throw error;
      throw folderDeletionConflict(await folderDeletionConflicts(this.prisma, id));
    });
  }

  move(actor: Principal, dto: MoveMediaDto) {
    return this.prisma.$transaction(async (tx) => {
      await lockAdmin(tx, this.sessions, actor);
      await lockMediaFolder(tx, dto.folderId);
      const items = await tx.media.findMany({
        where: { id: { in: dto.ids }, OR: libraryTypes },
        select: { id: true },
      });
      if (items.length !== dto.ids.length)
        throw new NotFoundException(
          'Un des médias sélectionnés n’est plus disponible.',
        );
      // Opération unique : un seul conflit de nom refuse tout le déplacement.
      const conflicts = await moveConflicts(tx, dto.ids, dto.folderId);
      if (conflicts.length) throw await moveConflict(tx, conflicts, dto.folderId);
      // Le classement ne modifie pas la version du fichier utilisée dans les URL.
      const ids = Prisma.join(items.map(({ id }) => Prisma.sql`${id}::uuid`));
      const updated = await tx.$executeRaw`
        UPDATE media SET folder_id = ${dto.folderId}::uuid WHERE id IN (${ids})
      `;
      if (updated !== dto.ids.length)
        throw new NotFoundException(
          'Un des médias sélectionnés n’est plus disponible.',
        );
    }).catch(async (error: unknown) => {
      // Violation levée par le SQL brut (P2010) : nom pris entre le contrôle et la mise à jour.
      if (!violatesIndex(error, mediaNameIndex)) throw error;
      throw await moveConflict(this.prisma, await moveConflicts(this.prisma, dto.ids, dto.folderId), dto.folderId);
    });
  }

  /**
   * Fichier ou miniature d'une image. Les droits sont vérifiés en base à chaque appel, y compris
   * lorsque le client présente un ETag : la réponse 304 n'est accordée qu'après ce contrôle.
   * L'ETag dépend de l'identifiant, de la version (updatedAt, modifiée à chaque remplacement) et de la variante.
   */
  async file(id: string, admin: boolean, thumbnail = false, ifNoneMatch?: string) {
    const item = await this.prisma.media.findFirst({
      where: admin ? { ...library, id } : { ...library, ...publiclyUsed, id },
      select: { id: true, path: true, format: true, updatedAt: true },
    });
    if (!item) throw new NotFoundException();
    const type = Object.values(formats).find(
      (format) => format.db === item.format,
    );
    if (!type) throw new NotFoundException();
    const version = `${item.id}.${item.updatedAt.getTime()}.${thumbnail ? 'miniature' : 'original'}`;
    const etag = `"${version}"`;
    if (matchesEtag(ifNoneMatch, etag))
      return { etag, notModified: true as const };
    try {
      if (thumbnail) {
        const cached = this.thumbnails.get(version);
        if (cached) {
          // Réinsertion : l'entrée devient la plus récente de la file LRU.
          this.thumbnails.delete(version);
          this.thumbnails.set(version, cached);
          return { etag, data: cached, mime: 'image/webp' };
        }
        const source = await readStoredFile(this.resolve(item.path));
        const data = await sharp(source)
          .resize(360, 270, { fit: 'inside', withoutEnlargement: true })
          .webp()
          .toBuffer();
        this.thumbnails.set(version, data);
        if (this.thumbnails.size > thumbnailCacheEntries)
          this.thumbnails.delete(this.thumbnails.keys().next().value!);
        return { etag, data, mime: 'image/webp' };
      }
      const source = await readStoredFile(this.resolve(item.path));
      return { etag, data: source, mime: type.mime };
    } catch {
      throw new NotFoundException();
    }
  }

  /**
   * Déclinaison publique d'une image (largeur parmi `variantWidths`, validée par le contrôleur).
   * Même contrôle de visibilité que l'original, en base, à chaque appel et avant toute réponse 304 :
   * une ancienne adresse de déclinaison ne donne plus rien dès que l'image n'est plus publiée.
   * Une image plus étroite que la largeur demandée n'est jamais agrandie : elle est réencodée en WebP à
   * sa propre largeur si cela l'allège d'au moins 10 %. L'original est servi tel quel, avec son propre
   * ETag, s'il est animé (une conversion figerait l'animation), si ce réencodage ne l'allège pas assez
   * ou si la conversion est impossible ou différée (file de conversions pleine).
   */
  async publicVariant(id: string, width: VariantWidth, ifNoneMatch?: string) {
    const item = await this.prisma.media.findFirst({
      where: { ...library, ...publiclyUsed, id },
      select: { id: true, type: true, path: true, format: true, updatedAt: true, sizeBytes: true },
    });
    if (!item) throw new NotFoundException();
    const type = Object.values(formats).find((format) => format.db === item.format);
    if (!type) throw new NotFoundException();
    const [sizes, animated] = await Promise.all([imageSizes([item]), animatedImagePaths([item])]);
    const size = sizes.get(item.path);
    const target = size && !animated.has(item.path) ? variantTarget(width, size.width) : undefined;
    const converted = target !== undefined && !prefersOriginal(item.path, target);
    const version = `${item.id}.${item.updatedAt.getTime()}`;
    const etag = `"${version}.${converted ? `w${target}` : 'original'}"`;
    if (matchesEtag(ifNoneMatch, etag)) return { etag, notModified: true as const };
    if (converted) {
      // Réencodage à la même largeur : conservé seulement s'il allège l'original d'au moins 10 %.
      const maxBytes = size!.width <= target ? Number(item.sizeBytes) * 0.9 : Infinity;
      const data = await imageVariant(item.path, item.format, target, maxBytes);
      if (data) return { etag, data, mime: 'image/webp' };
    }
    const source = await readStoredFile(this.resolve(item.path)).catch(() => {
      throw new NotFoundException();
    });
    return { etag: `"${version}.original"`, data: source, mime: type.mime };
  }

  async write(
    actor: Principal,
    buffer: Buffer | undefined,
    dto?: MediaDto,
    id?: string,
    folderId?: string,
  ) {
    if (!id && (!dto?.nom.trim() || (!dto.decorative && !dto.alt.trim())))
      throw new BadRequestException();
    // Nom déjà pris : refus avant le réencodage, le traitement le plus coûteux.
    if (!id && dto) await assertMediaNameFree(this.prisma, dto.nom.trim(), folderId);
    const image = await this.decode(buffer);
    return this.storeContent(actor, image, dto && {
      type: 'IMAGE', name: dto.nom.trim(), altText: dto.decorative ? '' : dto.alt.trim(), folderId,
    }, id);
  }

  async uploadPdf(actor: Principal, file: PdfUpload | undefined, dto: NamedDto, folderId?: string) {
    const { originalName, data } = validatePdfUpload(file);
    const name = dto.nom.trim() || originalName;
    await assertMediaNameFree(this.prisma, name, folderId);
    return this.storeContent(actor, { data, extension: 'pdf', format: 'PDF' }, {
      type: 'PDF', name, originalName, folderId,
    });
  }

  pdfVisual(actor: Principal, id: string) {
    const pending = this.previews.get(id);
    if (pending) return pending;
    const creation = this.ensurePdfVisual(actor, id).finally(() => this.previews.delete(id));
    this.previews.set(id, creation);
    return creation;
  }

  private async ensurePdfVisual(actor: Principal, id: string) {
    const source = await this.prisma.media.findFirst({ where: { id, ...pdfLibrary }, include: { preview: true } });
    if (!source) throw new NotFoundException();
    if (source.preview) return this.present(source.preview, true);
    const data = await renderPdfPage(this.resolve(source.path), 1, 'preview');
    try {
      const preview = await this.storeContent(actor, { data, extension: 'png', format: 'PNG' }, {
        type: 'IMAGE', name: source.name, altText: source.name, previewOfId: id,
      });
      if (preview?.type === 'IMAGE') return preview;
      throw new NotFoundException();
    } catch (error) {
      // L’index unique protège aussi deux instances qui génèrent le même aperçu.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      const preview = await this.prisma.media.findUnique({ where: { previewOfId: id } });
      if (!preview) throw error;
      return this.present(preview, true);
    }
  }

  async blockPdf(owner: BlockOwner, blockId: string, download: boolean, admin = false, slide?: number) {
    return this.openPdf(await this.blockPdfSource(owner, blockId, download, admin, slide), download);
  }

  /**
   * Nombre de pages ou page rendue (WebP sans perte). L'autorisation est vérifiée à chaque appel ;
   * seul le rendu, coûteux (conversion par le worker), est réutilisé depuis la mémoire.
   */
  async blockPdfRaster(owner: BlockOwner, blockId: string, admin: boolean, page?: number, slide?: number, hd = false) {
    const media = await this.blockPdfSource(owner, blockId, false, admin, slide);
    return page === undefined ? { pages: await this.pdfPageCount(media.path) } : this.pdfPage(media.path, page, hd ? 'hd' : 'page');
  }

  private async pdfPageCount(path: string) {
    const known = this.pdfPageCounts.get(path);
    if (known) return known;
    const pages = await pdfPageCount(this.resolve(path));
    this.pdfPageCounts.set(path, pages);
    if (this.pdfPageCounts.size > pdfPageCountEntries) this.pdfPageCounts.delete(this.pdfPageCounts.keys().next().value!);
    return pages;
  }

  /** Une seule conversion par page à la fois ; résultat conservé dans une file LRU bornée en octets. */
  private pdfPage(path: string, page: number, rendering: 'page' | 'hd') {
    const key = `${path}:${rendering}:${page}`;
    const cached = this.pdfPages.get(key);
    if (cached) {
      this.pdfPages.delete(key);
      this.pdfPages.set(key, cached);
      return Promise.resolve(cached);
    }
    const current = this.pdfRenders.get(key);
    if (current) return current;
    const render = renderPdfPage(this.resolve(path), page, rendering, 'webp').then(data => {
      this.pdfPages.set(key, data);
      this.pdfPagesBytes += data.length;
      for (const [oldest, value] of this.pdfPages) {
        if (this.pdfPagesBytes <= pdfPageCacheBytes) break;
        this.pdfPages.delete(oldest);
        this.pdfPagesBytes -= value.length;
      }
      return data;
    }).finally(() => this.pdfRenders.delete(key));
    this.pdfRenders.set(key, render);
    return render;
  }

  /** Oubli des pages d'un PDF supprimé ou remplacé (sa clé de fichier n'est jamais réutilisée). */
  private forgetPdfPages(path: string) {
    this.pdfPageCounts.delete(path);
    for (const [key, value] of this.pdfPages)
      if (key.startsWith(`${path}:`)) {
        this.pdfPages.delete(key);
        this.pdfPagesBytes -= value.length;
      }
  }

  private async blockPdfSource(owner: BlockOwner, blockId: string, download: boolean, admin: boolean, slide?: number) {
    // L’autorisation porte sur le bloc et son contenu, même si le fichier est réutilisé ailleurs. Un article
    // n'est servi publiquement que dans sa version publiée ; la page Association est publique dès son enregistrement.
    const version = owner.kind === 'article' ? { articleId: owner.id, ...(admin ? {} : published) } : undefined;
    const sourceFields = { path: true, originalName: true } as const;
    if (slide !== undefined) {
      if (slide < 0 || slide >= 24) throw new NotFoundException();
      const where = { position: slide, media: { previewOf: pdfLibrary } };
      const select = { viewPdf: true, downloadPdf: true, media: { select: { previewOf: { select: sourceFields } } } } as const;
      const image = version
        ? await this.prisma.articleBlockImage.findFirst({ where: { ...where, block: { id: blockId, type: 'CAROUSEL', version } }, select })
        : await this.prisma.associationBlockImage.findFirst({ where: { ...where, block: { id: blockId, type: 'CAROUSEL' } }, select });
      if (!image?.media.previewOf || !(download ? image.downloadPdf : image.viewPdf)) throw new NotFoundException();
      return image.media.previewOf;
    }
    const where = {
      id: blockId,
      OR: [{ type: 'PDF' as const, media: pdfLibrary }, { type: 'IMAGE' as const, media: { previewOf: pdfLibrary } }],
    };
    const select = { type: true, data: true, media: { select: { ...sourceFields, previewOf: { select: sourceFields } } } } as const;
    const block = version
      ? await this.prisma.articleBlock.findFirst({ where: { ...where, version }, select })
      : await this.prisma.associationBlock.findFirst({ where, select });
    const data = block?.data as { pdf?: { display?: boolean; download?: boolean }; viewPdf?: boolean; downloadPdf?: boolean } | null | undefined;
    if (block?.type === 'IMAGE') {
      if (!block.media?.previewOf || (download ? data?.downloadPdf : data?.viewPdf) !== true) throw new NotFoundException();
      return block.media.previewOf;
    }
    const settings = data?.pdf;
    if (!block?.media || (download ? settings?.download : settings?.display) !== true) throw new NotFoundException();
    return block.media;
  }

  async libraryPdf(id: string) {
    const media = await this.prisma.media.findFirst({
      where: { id, ...pdfLibrary }, select: { path: true, originalName: true },
    });
    if (!media) throw new NotFoundException();
    return this.openPdf(media, false);
  }

  private async openPdf(media: Pick<Media, 'path' | 'originalName'>, download: boolean) {
    const { file, size } = await openStoredFile(this.resolve(media.path)).catch(() => {
      throw new NotFoundException();
    });
    return {
      stream: file.createReadStream(), length: size,
      disposition: pdfDisposition(media.originalName ?? 'document.pdf', download),
    };
  }

  private async storeContent(
    actor: Principal,
    file: { data: Buffer; extension: string; format: Media['format']; animated?: boolean },
    creation?: Pick<Media, 'type' | 'name'> & { altText?: string; originalName?: string; folderId?: string; previewOfId?: string },
    id?: string,
  ) {
    const path = `content/${randomUUID()}.${file.extension}`;
    await mkdir(contentStorageDirectory, { recursive: true, mode: 0o700 });
    await writeStoredFileDurably(this.resolve(path), file.data);
    // Dimensions connues dès l'enregistrement : la médiathèque et les pages publiques les reçoivent sans relecture.
    const size = file.format === 'PDF' ? undefined : await rememberImageSize(path, file.data);
    let result;
    try {
      result = await this.prisma.$transaction(async (tx) => {
        await lockAdmin(tx, this.sessions, actor);
        const data = {
          path,
          format: file.format,
          sizeBytes: BigInt(file.data.length),
        };
        if (!id) {
          if (!creation) throw new BadRequestException();
          await lockMediaFolder(tx, creation.folderId);
          // Second contrôle dans la transaction ; les aperçus de PDF portent le nom de leur source et sont exclus.
          if (!creation.previewOfId) await assertMediaNameFree(tx, creation.name, creation.folderId);
          const item = await tx.media.create({
            data: {
              ...data,
              ...creation,
            },
          });
          await contentLog(
            tx,
            actor.userId,
            'MEDIA',
            item.id,
            'CREATE',
            creation.type === 'PDF' ? 'Document PDF importé.' : 'Image importée.',
          );
          return { imported: this.presentLibraryItem(item, file.animated, size) };
        }
        const item = await this.lock(tx, id);
        await tx.media.update({ where: { id }, data });
        await contentLog(
          tx,
          actor.userId,
          'MEDIA',
          id,
          'UPDATE',
          'Fichier image remplacé.',
        );
        return { previous: item.path };
      });
    } catch (error) {
      // Une réponse de commit perdue ne doit pas faire supprimer un fichier référencé.
      const stored = await this.prisma.media
        .findUnique({ where: { path } })
        .catch(() => undefined);
      if (stored === null) await this.remove(path);
      if (creation && violatesIndex(error, mediaNameIndex))
        throw await mediaNameConflict(this.prisma, creation.name, creation.folderId);
      throw error;
    }
    if (result.previous) {
      this.forgetThumbnails(id);
      await this.remove(result.previous);
    }
    return result.imported;
  }

  update(actor: Principal, id: string, dto: MediaDto) {
    const name = dto.nom.trim();
    if (!name) throw new BadRequestException();
    let folderId: string | null = null;
    return this.prisma.$transaction(async (tx) => {
      await lockAdmin(tx, this.sessions, actor);
      const item = await this.lock(tx, id, true);
      if (item.type === 'IMAGE' && !dto.decorative && !dto.alt.trim())
        throw new BadRequestException('Le texte alternatif est obligatoire.');
      folderId = item.folderId;
      // Contrôle seulement si le nom normalisé change : conserver son nom ou en changer la casse reste possible,
      // et le texte alternatif d'une copie homonyme antérieure à la règle d'unicité des noms reste modifiable avant son traitement.
      if (name.toLowerCase() !== item.name.trim().toLowerCase())
        await assertMediaNameFree(tx, name, item.folderId, id);
      await tx.media.update({
        where: { id },
        data: {
          name,
          altText: item.type === 'IMAGE' ? (dto.decorative ? '' : dto.alt.trim()) : null,
        },
      });
      await contentLog(
        tx,
        actor.userId,
        'MEDIA',
        id,
        'UPDATE',
        'Métadonnées du média modifiées.',
      );
    }).catch(async (error: unknown) => {
      throw violatesIndex(error, mediaNameIndex) ? await mediaNameConflict(this.prisma, name, folderId) : error;
    });
  }

  async delete(actor: Principal, id: string) {
    const paths = await this.prisma.$transaction(async (tx) => {
      await lockAdmin(tx, this.sessions, actor);
      const item = await this.lock(tx, id, true);
      const usage = await tx.media.findUniqueOrThrow({
        where: { id },
        select: {
          document: { select: { previewPath: true, _count: { select: { blocks: true, associationBlocks: true } } } },
          preview: {
            select: {
              path: true,
              _count: { select: { profiles: true, articleCovers: true, articleBlocks: true, articleBlockImages: true, categoryVisuals: true, associationBlocks: true, associationBlockImages: true } },
            },
          },
          _count: {
            select: {
              profiles: true,
              articleCovers: true,
              articleBlocks: true,
              articleBlockImages: true,
              categoryVisuals: true,
              categoryDefaultCovers: true,
              associationBlocks: true,
              associationBlockImages: true,
              homeBannerImages: true,
              defaultArticleCoverBanners: true,
              trails: true,
            },
          },
        },
      });
      // Comptage APRÈS le FOR UPDATE de this.lock() : une référence validée par une transaction concurrente
      // est visible ici. Les clés étrangères RESTRICT couvrent les références SQL ; le GPX référencé dans le
      // JSON des blocs est vérifié par gpxBlockUsage, protégé par le FOR KEY SHARE de TrailsService.blockPreview.
      // L’aperçu d’un PDF est supprimé avec lui : ses usages bloquent donc aussi la suppression du PDF.
      const counts = [usage._count, ...(usage.preview ? [usage.preview._count] : []), ...(usage.document ? [usage.document._count] : [])];
      if (usage._count.categoryDefaultCovers > 0)
        throw new MediaInUseError('Ce média est utilisé comme couverture de catégorie et ne peut pas être supprimé.');
      if (counts.some(count => Object.values(count).some(value => value > 0)))
        throw new ConflictException(
          'Ce média est utilisé et ne peut pas être supprimé.',
        );
      if (item.type === 'GPX' && (await gpxBlockUsage(tx, id) || await gpxAssociationUsage(tx, id)))
        throw new ConflictException(
          'Ce GPX est utilisé par un article ou la page Association et ne peut pas être supprimé.',
        );
      await tx.media.delete({ where: { id } });
      await contentLog(
        tx,
        actor.userId,
        'MEDIA',
        id,
        'DELETE',
        item.type === 'IMAGE' ? 'Image supprimée.' : `Fichier ${item.type} supprimé.`,
      );
      return [item.path, ...(usage.preview ? [usage.preview.path] : []), ...(usage.document?.previewPath ? [usage.document.previewPath] : [])];
    });
    // Fichiers supprimés après le commit : une panne ici laisse un fichier orphelin (détecté par
    // media-reconcile), jamais une ligne pointant vers un fichier absent.
    this.forgetThumbnails(id);
    for (const path of paths) await this.remove(path);
  }

  /** Purge mémoire après remplacement ou suppression ; la clé versionnée empêchait déjà toute réutilisation. */
  private forgetThumbnails(id?: string) {
    if (!id) return;
    // Supprimer pendant le parcours d’une Map est sûr en JavaScript.
    for (const key of this.thumbnails.keys())
      if (key.startsWith(`${id}.`)) this.thumbnails.delete(key);
  }

  private async lock(
    tx: Prisma.TransactionClient,
    id: string,
    includeLibrary = false,
  ) {
    await tx.$queryRaw`SELECT id FROM media WHERE id = ${id}::uuid FOR UPDATE`;
    const item = await tx.media.findFirst({
      where: { id, OR: includeLibrary ? libraryTypes : [libraryByType.IMAGE] },
    });
    if (!item) throw new NotFoundException();
    return item;
  }

  private resolve(path: string) {
    const file = storedFilePath('content', path);
    if (!file) throw new NotFoundException();
    return file;
  }


  private async remove(path: string) {
    forgetAnimatedImage(path);
    // Les déclinaisons suivent leur original : supprimées avec lui, ou lors de son remplacement.
    if (path.startsWith('content/')) {
      await removeImageVariants(path);
      this.forgetPdfPages(path);
    }
    try {
      await unlink(
        path.startsWith('trails/') ? gpxPath(path) : path.startsWith('documents/') ? resolveDocumentPath(path) : this.resolve(path),
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        this.logger.warn('Un fichier média doit être purgé.');
    }
  }

  /**
   * Réencode systématiquement l'image importée ; le fichier reçu n'est jamais stocké ni servi.
   * Sharp ne recopie aucune métadonnée (EXIF, GPS, XMP, IPTC) sans demande explicite.
   */
  private async decode(buffer?: Buffer) {
    const { maxPixels, storedBytes } = imageLimits.library;
    const { format, animation, image } = await openImageInput(buffer, { maxPixels, allowAnimation: true });
    // Une animation n'a pas d'orientation EXIF : `autoOrient` pivoterait la bande verticale des images.
    // Durées et répétition sont transmises explicitement à l'encodeur WebP animé.
    const encoding = animation
      ? { stored: 'webp' as const, encode: (input: Sharp) => input.webp({ quality: 80, delay: animation.delay, loop: animation.loop }) }
      : libraryEncodings[format as keyof typeof libraryEncodings];
    const data = await processImage(() => encoding.encode(animation ? image : image.autoOrient()).toBuffer());
    if (animation) await verifyAnimation(data, animation);
    if (data.length > storedBytes)
      throw imageRejections.outputTooLarge(storedBytes / 1024 / 1024);
    return { data, extension: encoding.stored, format: formats[encoding.stored].db, animated: Boolean(animation) };
  }

  private presentLibraryItem(item: LibraryMedia, animated = false, size?: ImageSize) {
    const common = {
      type: item.type,
      folderId: item.folderId,
      id: item.id,
      nom: item.name,
      createdAt: item.createdAt,
      tailleKo: Math.max(1, Math.round(Number(item.sizeBytes) / 1024)),
    };
    if (item.type === 'GPX') return { ...common, type: 'GPX' as const };
    if (item.type === 'PDF') return { ...common, type: 'PDF' as const, originalName: item.originalName ?? item.name };
    if (item.type === 'DOCUMENT' && item.document) return documentListItem(item, item.document);
    return {
      ...this.present(item, true, animated, size),
      ...common,
      type: 'IMAGE' as const,
      thumbnail: `/admin/content/media/${item.id}/thumbnail?v=${item.updatedAt.getTime()}`,
    };
  }

  private present(item: LibraryMedia, admin: boolean, animated = false, size?: ImageSize) {
    return presentMedia(item, admin, animated, size);
  }
}

/** Revalidation : l'en-tête If-None-Match contient l'ETag courant (forme faible acceptée). */
function matchesEtag(ifNoneMatch: string | undefined, etag: string) {
  return Boolean(ifNoneMatch?.split(',').some(value => value.trim().replace(/^W\//, '') === etag));
}

/**
 * Métadonnées publiques des images de la médiathèque désignées par un contenu publié.
 * Les appelants ne transmettent que des identifiants lus dans des versions publiées, dans les visuels
 * des catégories qui contiennent un article visible, dans la page Association ou dans les réglages
 * de l'accueil : ce sont exactement les cas couverts par `publiclyUsed`, sans relire toutes les
 * relations de chaque média (requête globale coûteuse sur un volume d'archives).
 */
export async function publicMedias(db: Prisma.TransactionClient, ids: Iterable<string | null | undefined>) {
  const unique = [...new Set([...ids].filter((id): id is string => Boolean(id)))];
  if (!unique.length) return [];
  const items = await db.media.findMany({
    omit: { gpxElevations: true },
    where: { ...library, id: { in: unique } },
    orderBy: { id: 'asc' },
  });
  const [animated, sizes] = await Promise.all([animatedImagePaths(items), imageSizes(items)]);
  return items.map(item => presentMedia(item, false, animated.has(item.path), sizes.get(item.path)));
}

/**
 * `largeur` et `hauteur` : dimensions affichées de l'image (0 si illisibles). Elles permettent au
 * navigateur de réserver la place de l'image et de choisir la déclinaison adaptée.
 */
function presentMedia(item: LibraryMedia, admin: boolean, animated = false, size?: ImageSize) {
  return {
    id: item.id,
    ...(animated ? { animated: true } : {}),
    nom: item.name,
    alt: item.altText ?? '',
    ...(item.previewOfId ? { fromPdf: true, ...(admin ? { sourcePdfId: item.previewOfId } : {}) } : {}),
    ...(item.altText === '' ? { decorative: true } : {}),
    format: Object.values(formats).find((format) => format.db === item.format)
      ?.display,
    tailleKo: Math.max(1, Math.round(Number(item.sizeBytes) / 1024)),
    largeur: size?.width ?? 0,
    hauteur: size?.height ?? 0,
    createdAt: item.createdAt,
    file: admin
      ? `/admin/content/media/${item.id}/file?v=${item.updatedAt.getTime()}`
      : `/media/${item.id}?v=${item.updatedAt.getTime()}`,
  };
}
