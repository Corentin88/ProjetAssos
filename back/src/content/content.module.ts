import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  ServiceUnavailableException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { defer, finalize } from 'rxjs';
import type { Request, Response } from 'express';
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
import type { Principal } from '../auth/session.service.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { ArticlesService } from './articles.service.js';
import {
  AdminArticlesQuery,
  ArticleActionDto,
  ArticleDto,
  CarouselDto,
  CategoryOrganizationDto,
  ClassificationDto,
  MediaDto,
  MediaClassificationDto,
  MediaFolderDto,
  MediaLibraryQuery,
  MoveMediaDto,
  NamedDto,
} from './content.dto.js';
import { MediaService } from './media.service.js';
import { pdfMaxBytes } from '../config/runtime.module.js';
import { pdfDisposition, pdfMime } from './pdf-document.js';
import type { PdfUpload } from './pdf-document.js';
import { GpxUploadDto, gpxSizeLimit, parseGpxUpload, TrailsService } from './trails.js';
import { ImageUploadLimit, imageLimits } from '../image-input.js';
import { AddressSearchDto } from './map-blocks.dto.js';
import { searchAddress } from './location-search.js';
import { InvalidatePublicContent, PublicContentCache } from './public-content-cache.js';
import { categoryOrganizationRevision, categoryVisual, classification, ClassificationService } from './classification.service.js';
import { DocumentsService } from './documents.service.js';
import { presentationMaxBytes } from './document-input.js';
import type { DocumentUpload } from './document-input.js';

function snapshot(
  prisma: PrismaService,
  articles: ArticlesService,
  media: MediaService,
  admin: boolean,
  metadataOnly = false,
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

/**
 * Politique de cache des images servies par l'API.
 * - `no-cache` : le navigateur peut conserver le fichier, mais doit le revalider auprès de l'API avant
 *   chaque réutilisation. L'API revérifie alors les droits (publication, rôle administrateur) avant de
 *   répondre 304 : une révocation ou un retrait de publication prend effet immédiatement.
 * - `private` pour la médiathèque d'administration : aucun cache partagé (proxy, CDN) ne peut stocker ces réponses.
 */
function mediaResponse(
  response: Response,
  scope: 'public' | 'private',
  file: Awaited<ReturnType<MediaService['file']>>,
) {
  response.set({
    'Cache-Control': scope === 'private' ? 'private, no-cache' : 'no-cache',
    ETag: file.etag,
  });
  if ('notModified' in file) {
    response.status(304);
    return;
  }
  return new StreamableFile(file.data, { type: file.mime });
}

function pdfDownload(mode: string) {
  if (mode !== 'view' && mode !== 'download') throw new NotFoundException();
  return mode === 'download';
}

function pdfResponse(file: Awaited<ReturnType<MediaService['articlePdf']>>) {
  return new StreamableFile(file.stream, { type: pdfMime, length: file.length, disposition: file.disposition });
}

async function articlePdfResponse(media: MediaService, id: string, blockId: string, mode: string, admin: boolean, slide?: number, page?: number) {
  if (mode === 'info' || mode === 'page' || mode === 'hd') {
    if (mode !== 'info' && page === undefined) throw new BadRequestException();
    const result = await media.articlePdfRaster(id, blockId, admin, mode === 'info' ? undefined : page, slide, mode === 'hd');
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
    private readonly documents: DocumentsService,
  ) {}

  @Get('content')
  content() {
    return this.cache.get(() => snapshot(this.prisma, this.articles, this.media, false));
  }

  @Get('articles/:id/suggestions')
  suggested(@Param('id', ParseUUIDPipe) id: string) {
    return this.articles.suggested(id);
  }

  @Get('media/:id')
  async image(@Param('id', ParseUUIDPipe) id: string, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return mediaResponse(response, 'public', await this.media.file(id, false, false, request.headers['if-none-match']));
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

  @Get('articles/:articleId/blocks/:blockId/documents/:mediaId/:mode')
  @UseGuards(AccessGuard)
  @Header('Cache-Control', 'private, no-store')
  document(
    @Param('articleId', ParseUUIDPipe) articleId: string, @Param('blockId', ParseUUIDPipe) blockId: string,
    @Param('mediaId', ParseUUIDPipe) mediaId: string, @Param('mode') mode: string,
    @Query('page', new ParseIntPipe({ optional: true })) page?: number,
  ) {
    return this.documents.access(mediaId, mode, page, { articleId, blockId });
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
    const { stream, size, filename } = await this.trails.download(id, blockId);
    return new StreamableFile(stream, {
      length: size,
      type: 'application/gpx+xml',
      // Nom actuel du média, nettoyé par gpxDownloadName puis encodé (repli ASCII et filename* UTF-8).
      disposition: pdfDisposition(filename, true),
    });
  }
}

// Limite propre aux images : les autres envois multipart gardent leurs propres limites.
const uploadOptions = {
  limits: {
    fileSize: imageLimits.library.uploadBytes,
    files: 1,
    fields: 3,
    fieldSize: 4096,
    parts: 5,
  },
};
// Un champ texte facultatif : le nom affiché du GPX.
const gpxUploadOptions = {
  limits: { fileSize: gpxSizeLimit, files: 1, fields: 1, fieldSize: 4096, parts: 3 },
};

@Injectable()
class DocumentUploadLimit implements NestInterceptor {
  private active = 0;

  intercept(_context: ExecutionContext, next: CallHandler) {
    return defer(() => {
      if (this.active >= 2) throw new ServiceUnavailableException('Deux imports documentaires sont déjà en cours.');
      this.active++;
      return defer(() => next.handle()).pipe(finalize(() => { this.active--; }));
    });
  }
}

@Controller('admin/content')
@UseGuards(AccessGuard, BrowserOriginGuard, RoleGuard)
@UseInterceptors(InvalidatePublicContent)
@Roles('ADMIN')
class AdminContentController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly articles: ArticlesService,
    private readonly media: MediaService,
    private readonly trails: TrailsService,
    private readonly classifications: ClassificationService,
    private readonly documents: DocumentsService,
  ) {}

  @Get()
  content(@Query('metadata') metadata?: string) {
    return snapshot(this.prisma, this.articles, this.media, true, metadata === '1');
  }

  @Get('articles')
  page(@Query() query: AdminArticlesQuery) {
    return this.articles.adminPage(query);
  }

  @Get('articles/options')
  publishedOptions() {
    return this.articles.publishedOptions();
  }

  @Get('articles/:id')
  article(@Param('id', ParseUUIDPipe) id: string) {
    return this.articles.adminDetail(id);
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
    return this.classifications.save(actor, classification(kind), dto);
  }

  @Patch('classification/category-organization')
  @HttpCode(204)
  organizeCategories(@CurrentUser() actor: Principal, @Body() dto: CategoryOrganizationDto) {
    return this.classifications.organize(actor, dto);
  }

  @Patch('classification/:kind/:id')
  updateClassification(
    @CurrentUser() actor: Principal,
    @Param('kind') kind: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ClassificationDto,
  ) {
    return this.classifications.save(actor, classification(kind), dto, id);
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
    return this.classifications.remove(actor, kind, id);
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
  async thumbnail(@Param('id', ParseUUIDPipe) id: string, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return mediaResponse(response, 'private', await this.media.file(id, true, true, request.headers['if-none-match']));
  }

  @Get('media/:id/file')
  async image(@Param('id', ParseUUIDPipe) id: string, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return mediaResponse(response, 'private', await this.media.file(id, true, false, request.headers['if-none-match']));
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

  @Post('media/document')
  @UseInterceptors(DocumentUploadLimit, FileInterceptor('file', {
    // Plafond commun aux formats (50 Mio, présentations) ; la limite propre à chaque extension est vérifiée ensuite.
    limits: { fileSize: presentationMaxBytes + 1, files: 1, fields: 1, fieldSize: 4096, parts: 3 },
  }))
  uploadDocument(@CurrentUser() actor: Principal, @UploadedFile() file: DocumentUpload | undefined, @Body() dto: NamedDto,
    @Query('folderId', new ParseUUIDPipe({ optional: true })) folderId?: string) {
    return this.documents.upload(actor, file, dto.nom, folderId);
  }

  @Get('documents/:mediaId/:mode')
  @Header('Cache-Control', 'private, no-store')
  document(@Param('mediaId', ParseUUIDPipe) mediaId: string, @Param('mode') mode: string,
    @Query('page', new ParseIntPipe({ optional: true })) page?: number) {
    return this.documents.access(mediaId, mode, page);
  }

  @Post('documents/:mediaId/retry')
  @HttpCode(204)
  retryDocument(@CurrentUser() actor: Principal, @Param('mediaId', ParseUUIDPipe) mediaId: string) {
    return this.documents.retry(actor, mediaId);
  }

  @Post('media')
  @UseInterceptors(ImageUploadLimit, FileInterceptor('image', uploadOptions))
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
    @UploadedFile() file: { buffer: Buffer; originalname: string } | undefined,
    @Body() dto: GpxUploadDto,
    @Query('folderId', new ParseUUIDPipe({ optional: true })) folderId?: string,
  ) {
    return this.trails.upload(actor, file?.buffer, file?.originalname, folderId, dto.nom);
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
    ImageUploadLimit,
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
}

@Module({
  imports: [AuthModule],
  controllers: [PublicContentController, AdminContentController],
  providers: [ArticlesService, MediaService, TrailsService, ClassificationService, DocumentsService, DocumentUploadLimit],
})
export class ContentModule {}
