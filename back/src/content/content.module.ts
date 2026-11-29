import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Module,
  NotFoundException,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Prisma } from '../../generated/prisma/client.js';
import {
  AccessGuard,
  BrowserOriginGuard,
  CurrentUser,
  RoleGuard,
  Roles,
} from '../auth/access.guard.js';
import { ConfirmDto } from '../auth/auth.dto.js';
import { AuthModule } from '../auth/auth.module.js';
import { SessionService } from '../auth/session.service.js';
import type { Principal } from '../auth/session.service.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { ArticlesService } from './articles.service.js';
import {
  ArticleActionDto,
  ArticleDto,
  CarouselDto,
  ClassificationDto,
  MediaDto,
  MediaClassificationDto,
  MediaFolderDto,
  MediaLibraryQuery,
  MoveMediaDto,
  NamedDto,
} from './content.dto.js';
import { contentLog, contentSlug, lockAdmin } from './content.shared.js';
import { ContentInputError } from './content-input.error.js';
import { MediaService } from './media.service.js';
import { pdfMaxBytes } from '../config/runtime.module.js';
import { pdfMime } from './pdf-document.js';
import type { PdfUpload } from './pdf-document.js';
import { gpxSizeLimit, parseGpxUpload, TrailsService } from './trails.js';
import { AddressSearchDto } from './map-blocks.dto.js';
import { searchAddress } from './location-search.js';
import { InvalidatePublicContent, PublicContentCache } from './public-content-cache.js';

function snapshot(
  prisma: PrismaService,
  articles: ArticlesService,
  media: MediaService,
  admin: boolean,
) {
  return prisma.$transaction(
    async (tx) => {
      const select = {
        id: true,
        name: true,
        slug: true,
        articles: { select: { version: { select: { articleId: true } } } },
        _count: { select: { media: true } },
      } as const;
      const items = await articles.list(admin, tx);
      const categories = await tx.category.findMany({
        select: { ...select, icon: true, visualMediaId: true },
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
        categories: categories.map(item => ({
          ...classify(item),
          visual: admin || visibleCategories.has(item.id) ? categoryVisual(item) : null,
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

function pdfDownload(mode: string) {
  if (mode !== 'view' && mode !== 'download') throw new NotFoundException();
  return mode === 'download';
}

function pdfResponse(file: Awaited<ReturnType<MediaService['articlePdf']>>) {
  return new StreamableFile(file.stream, { type: pdfMime, length: file.length, disposition: file.disposition });
}

async function articlePdfResponse(media: MediaService, id: string, blockId: string, mode: string, admin: boolean, slide?: number, page?: number) {
  if (mode === 'info' || mode === 'page') {
    if (mode === 'page' && page === undefined) throw new BadRequestException();
    const result = await media.articlePdfRaster(id, blockId, admin, mode === 'page' ? page : undefined, slide);
    return Buffer.isBuffer(result) ? new StreamableFile(result, { type: 'image/png' }) : result;
  }
  return pdfResponse(await media.articlePdf(id, blockId, pdfDownload(mode), admin, slide));
}

@Controller()
class PublicContentController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly articles: ArticlesService,
    private readonly media: MediaService,
    private readonly trails: TrailsService,
    private readonly cache: PublicContentCache,
  ) {}

  @Get('content')
  content() {
    return this.cache.get(() => snapshot(this.prisma, this.articles, this.media, false));
  }

  @Get('media/:id')
  async image(@Param('id', ParseUUIDPipe) id: string) {
    const file = await this.media.file(id, false);
    return new StreamableFile(file.data, { type: file.mime });
  }

  @Get('articles/:id/blocks/:blockId/pdf/:mode')
  articlePdf(@Param('id', ParseUUIDPipe) id: string, @Param('blockId', ParseUUIDPipe) blockId: string, @Param('mode') mode: string,
    @Query('slide', new ParseIntPipe({ optional: true })) slide?: number, @Query('page', new ParseIntPipe({ optional: true })) page?: number) {
    return articlePdfResponse(this.media, id, blockId, mode, false, slide, page);
  }

  @Get('articles/:id/gpx')
  @UseGuards(AccessGuard)
  gpx(@Param('id', ParseUUIDPipe) id: string) {
    return this.gpxFile(id);
  }

  @Get('articles/:id/gpx/map')
  gpxMap(@Param('id', ParseUUIDPipe) id: string) {
    return this.trails.map(id);
  }

  @Get('articles/:id/blocks/:blockId/gpx/map')
  gpxBlockMap(@Param('id', ParseUUIDPipe) id: string, @Param('blockId', ParseUUIDPipe) blockId: string) {
    return this.trails.map(id, blockId);
  }

  @Get('articles/:id/blocks/:blockId/gpx')
  @UseGuards(AccessGuard)
  gpxBlock(@Param('id', ParseUUIDPipe) id: string, @Param('blockId', ParseUUIDPipe) blockId: string) {
    return this.gpxFile(id, blockId);
  }

  private async gpxFile(id: string, blockId?: string) {
    const { stream, size } = await this.trails.download(id, blockId);
    return new StreamableFile(stream, {
      length: size,
      type: 'application/gpx+xml',
      disposition: 'attachment; filename="parcours.gpx"',
    });
  }
}

type Classification = 'categories' | 'tags';
function categoryVisual(category: { icon: string | null; visualMediaId: string | null }) {
  if (category.icon) return { icon: category.icon };
  if (category.visualMediaId) return { mediaId: category.visualMediaId };
  return null;
}

function classification(kind: string): Classification {
  if (kind !== 'categories' && kind !== 'tags') throw new BadRequestException();
  return kind;
}

const uploadOptions = {
  limits: {
    fileSize: 8 * 1024 * 1024,
    files: 1,
    fields: 3,
    fieldSize: 4096,
    parts: 5,
  },
};
const gpxUploadOptions = {
  limits: { fileSize: gpxSizeLimit, files: 1, fields: 0, parts: 2 },
};

@Controller('admin/content')
@UseGuards(AccessGuard, BrowserOriginGuard, RoleGuard)
@UseInterceptors(InvalidatePublicContent)
@Roles('ADMIN')
class AdminContentController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly articles: ArticlesService,
    private readonly media: MediaService,
    private readonly sessions: SessionService,
    private readonly trails: TrailsService,
  ) {}

  @Get()
  content() {
    return snapshot(this.prisma, this.articles, this.media, true);
  }

  @Patch('carousel')
  @HttpCode(204)
  carousel(@CurrentUser() actor: Principal, @Body() dto: CarouselDto) {
    return this.articles.updateCarousel(actor, dto.articleIds, dto.displaySeconds);
  }

  @Post('articles')
  create(@CurrentUser() actor: Principal, @Body() dto: ArticleDto) {
    return this.articles.create(actor, dto);
  }

  @Patch('articles/:id')
  update(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ArticleDto,
  ) {
    return this.articles.update(actor, id, dto);
  }

  @Post('articles/:id/actions')
  @HttpCode(200)
  action(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ArticleActionDto,
  ) {
    return this.articles.action(actor, id, dto);
  }

  @Post('classification/:kind')
  createClassification(
    @CurrentUser() actor: Principal,
    @Param('kind') kind: string,
    @Body() dto: ClassificationDto,
  ) {
    return this.classify(actor, classification(kind), dto);
  }

  @Patch('classification/:kind/:id')
  updateClassification(
    @CurrentUser() actor: Principal,
    @Param('kind') kind: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ClassificationDto,
  ) {
    return this.classify(actor, classification(kind), dto, id);
  }

  @Delete('classification/:kind/:id')
  @HttpCode(204)
  removeClassification(
    @CurrentUser() actor: Principal,
    @Param('kind') value: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConfirmDto,
  ) {
    const kind = classification(value);
    if (!dto.confirmed) throw new ConflictException();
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

  @Get('media')
  browseMedia(@Query() query: MediaLibraryQuery) {
    return this.media.browse(query);
  }

  @Get('media-folders')
  mediaFolders() {
    return this.media.folders();
  }

  @Post('media-folders')
  createMediaFolder(@CurrentUser() actor: Principal, @Body() dto: MediaFolderDto) {
    return this.media.createFolder(actor, dto);
  }

  @Patch('media-folders/:id')
  @HttpCode(204)
  renameMediaFolder(@CurrentUser() actor: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: NamedDto) {
    return this.media.renameFolder(actor, id, dto);
  }

  @Delete('media-folders/:id')
  @HttpCode(204)
  deleteMediaFolder(@CurrentUser() actor: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ConfirmDto) {
    return this.media.deleteFolder(actor, id, dto.confirmed);
  }

  @Patch('media/move')
  @HttpCode(204)
  moveMedia(@CurrentUser() actor: Principal, @Body() dto: MoveMediaDto) {
    return this.media.move(actor, dto);
  }

  @Patch('media/:id/classification')
  @HttpCode(204)
  classifyMedia(@CurrentUser() actor: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MediaClassificationDto) {
    return this.media.classify(actor, id, dto);
  }

  @Get('media/:id')
  mediaDetails(@Param('id', ParseUUIDPipe) id: string) {
    return this.media.details(id);
  }

  @Get('media/:id/thumbnail')
  async thumbnail(@Param('id', ParseUUIDPipe) id: string) {
    const file = await this.media.file(id, true, true);
    return new StreamableFile(file.data, { type: file.mime });
  }

  @Get('media/:id/file')
  async image(@Param('id', ParseUUIDPipe) id: string) {
    const file = await this.media.file(id, true);
    return new StreamableFile(file.data, { type: file.mime });
  }

  @Get('media/:id/pdf')
  async libraryPdf(@Param('id', ParseUUIDPipe) id: string) {
    return pdfResponse(await this.media.libraryPdf(id));
  }

  @Get('articles/:id/blocks/:blockId/pdf/:mode')
  articlePdf(@Param('id', ParseUUIDPipe) id: string, @Param('blockId', ParseUUIDPipe) blockId: string, @Param('mode') mode: string,
    @Query('slide', new ParseIntPipe({ optional: true })) slide?: number, @Query('page', new ParseIntPipe({ optional: true })) page?: number) {
    return articlePdfResponse(this.media, id, blockId, mode, true, slide, page);
  }

  @Post('media/:id/pdf-visual')
  pdfVisual(@CurrentUser() actor: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.media.pdfVisual(actor, id);
  }

  @Post('media/pdf')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: pdfMaxBytes + 1, files: 1, fields: 1, fieldSize: 4096, parts: 3 } }))
  uploadPdf(@CurrentUser() actor: Principal, @UploadedFile() file: PdfUpload, @Body() dto: NamedDto,
    @Query('folderId', new ParseUUIDPipe({ optional: true })) folderId?: string) {
    return this.media.uploadPdf(actor, file, dto, folderId);
  }

  @Post('media')
  @UseInterceptors(FileInterceptor('image', uploadOptions))
  upload(
    @CurrentUser() actor: Principal,
    @UploadedFile() file: { buffer: Buffer },
    @Body() dto: MediaDto,
    @Query('folderId', new ParseUUIDPipe({ optional: true })) folderId?: string,
  ) {
    return this.media.write(actor, file?.buffer, dto, undefined, folderId);
  }

  @Get('gpx')
  listGpx() {
    return this.trails.list();
  }

  @Post('locations/search')
  @HttpCode(200)
  findAddress(@Body() dto: AddressSearchDto) {
    return searchAddress(dto.address);
  }

  @Get('gpx/:id/preview')
  gpxPreview(@Param('id', ParseUUIDPipe) id: string) {
    return this.trails.preview(id);
  }

  @Post('gpx/:id/elevation')
  @HttpCode(200)
  enrichGpx(@CurrentUser() actor: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.trails.enrich(actor, id);
  }

  @Post('gpx/preview')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', gpxUploadOptions))
  previewGpxUpload(@UploadedFile() file?: { buffer: Buffer }) {
    return parseGpxUpload(file?.buffer);
  }

  @Post('gpx')
  @UseInterceptors(FileInterceptor('file', gpxUploadOptions))
  uploadGpx(
    @CurrentUser() actor: Principal,
    @UploadedFile() file?: { buffer: Buffer; originalname: string },
    @Query('folderId', new ParseUUIDPipe({ optional: true })) folderId?: string,
  ) {
    return this.trails.upload(actor, file?.buffer, file?.originalname, folderId);
  }

  @Patch('media/:id')
  @HttpCode(204)
  metadata(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MediaDto,
  ) {
    return this.media.update(actor, id, dto);
  }

  @Post('media/:id/replace')
  @HttpCode(204)
  @UseInterceptors(
    FileInterceptor('image', {
      limits: { ...uploadOptions.limits, fields: 0, parts: 2 },
    }),
  )
  replace(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: { buffer: Buffer },
  ) {
    return this.media.write(actor, file?.buffer, undefined, id);
  }

  @Delete('media/:id')
  @HttpCode(204)
  delete(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.media.delete(actor, id);
  }

  private classify(
    actor: Principal,
    kind: Classification,
    dto: ClassificationDto,
    id?: string,
  ) {
    const name = dto.nom.trim();
    if (!name) throw new BadRequestException();
    if (dto.visual !== undefined && kind !== 'categories') throw new BadRequestException();
    if (dto.visual && Boolean(dto.visual.icon) === Boolean(dto.visual.mediaId))
      throw new ContentInputError('Choisissez une icône ou une image pour la catégorie.');
    return this.prisma.$transaction(async (tx) => {
      await lockAdmin(tx, this.sessions, actor);
      // Deux administrateurs peuvent créer un même libellé en parallèle.
      const lock = kind === 'categories' ? 8476104 : 8476105;
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(${lock}::bigint)`;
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
      let item: { id: string; name: string; slug: string; visual?: ReturnType<typeof categoryVisual> };
      if (kind === 'categories') {
        const category = id
          ? await tx.category.update({ where: { id }, data: { name, ...visual } })
          : await tx.category.create({ data: { name, slug, ...visual } });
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
      return { id: item.id, nom: item.name, slug: item.slug, visual: item.visual };
    });
  }
}

@Module({
  imports: [AuthModule],
  controllers: [PublicContentController, AdminContentController],
  providers: [ArticlesService, MediaService, TrailsService],
})
export class ContentModule {}
