import { Controller, Get, Header, NotFoundException, Param, ParseIntPipe, ParseUUIDPipe, Query, Req, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AccessGuard } from '../auth/access.guard.js';
import { ArticlesService } from './articles.service.js';
import { blockPdfResponse, mediaResponse } from './content-responses.js';
import type { BlockOwner } from './content.shared.js';
import { PublicArticlesQuery } from './content.dto.js';
import { DocumentsService } from './documents.service.js';
import { isVariantWidth } from './image-variants.js';
import { MediaService } from './media.service.js';
import { pdfDisposition } from './pdf-document.js';
import { PublicArticlesService } from './public-articles.service.js';
import { PublicContentCache, sendPublic } from './public-content-cache.js';
import { TrailsService } from './trails.js';

const article = (id: string): BlockOwner => ({ kind: 'article', id });
const association: BlockOwner = { kind: 'association' };

/**
 * Lecture publique du contenu ; le GPX brut et les documents exigent une session (AccessGuard).
 * Le contenu public est découpé : aucune réponse ne transporte plus le corps de tous les
 * articles. Les lectures `content/*` sont anonymes, mises en cache et revalidables par ETag (304).
 */
@Controller()
export class PublicContentController {
  constructor(
    private readonly publicArticles: PublicArticlesService,
    private readonly articles: ArticlesService,
    private readonly media: MediaService,
    private readonly trails: TrailsService,
    private readonly cache: PublicContentCache,
    private readonly documents: DocumentsService,
  ) {}

  @Get('content/site')
  async site(@Res({ passthrough: true }) response: Response) {
    return sendPublic(response, await this.cache.get('site', () => this.publicArticles.site()));
  }

  @Get('content/home')
  async home(@Res({ passthrough: true }) response: Response) {
    return sendPublic(response, await this.cache.get('home', () => this.publicArticles.home()));
  }

  @Get('content/articles')
  async list(@Query() query: PublicArticlesQuery, @Res({ passthrough: true }) response: Response) {
    // Clé normalisée : l'ordre des paramètres de l'adresse ne multiplie pas les calculs.
    const key = 'articles:' + JSON.stringify([query.q?.trim() || '', query.annee ?? '', query.du ?? '', query.au ?? '',
      query.cat ?? '', query.tag ?? '', query.tri ?? 'date', query.ordre ?? 'decroissant', query.page ?? 1, query.limit ?? 0]);
    return sendPublic(response, await this.cache.get(key, () => this.publicArticles.list(query)));
  }

  @Get('content/articles/:slug')
  async article(@Param('slug') slug: string, @Res({ passthrough: true }) response: Response) {
    if (slug.length > 255) throw new NotFoundException();
    return sendPublic(response, await this.cache.get(`article:${slug}`, () => this.publicArticles.detail(slug)));
  }

  @Get('articles/:id/suggestions')
  async suggested(@Param('id', ParseUUIDPipe) id: string) {
    const articles = await this.articles.suggested(id);
    return { articles, medias: await this.publicArticles.suggestionMedias(articles) };
  }

  @Get('media/:id')
  async image(@Param('id', ParseUUIDPipe) id: string, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return mediaResponse(response, 'public', await this.media.file(id, false, false, request.headers['if-none-match']));
  }

  /** Déclinaison WebP d'une image publique ; seules les largeurs prévues existent (404 sinon). */
  @Get('media/:id/variants/:width')
  async imageVariant(@Param('id', ParseUUIDPipe) id: string, @Param('width') width: string, @Req() request: Request,
    @Res({ passthrough: true }) response: Response) {
    // Forme canonique exigée (« 0360 » ou « 360.0 » refusés) : une seule adresse par déclinaison.
    const value = Number(width);
    if (String(value) !== width || !isVariantWidth(value)) throw new NotFoundException();
    return mediaResponse(response, 'public', await this.media.publicVariant(id, value, request.headers['if-none-match']));
  }

  @Get('articles/:id/blocks/:blockId/pdf/:mode')
  articlePdf(@Param('id', ParseUUIDPipe) id: string, @Param('blockId', ParseUUIDPipe) blockId: string, @Param('mode') mode: string,
    @Query('slide', new ParseIntPipe({ optional: true })) slide?: number, @Query('page', new ParseIntPipe({ optional: true })) page?: number) {
    return blockPdfResponse(this.media, article(id), blockId, mode, false, slide, page);
  }

  /** PDF d'un bloc de la page Association, publique dès son enregistrement. */
  @Get('association/blocks/:blockId/pdf/:mode')
  associationPdf(@Param('blockId', ParseUUIDPipe) blockId: string, @Param('mode') mode: string,
    @Query('slide', new ParseIntPipe({ optional: true })) slide?: number, @Query('page', new ParseIntPipe({ optional: true })) page?: number) {
    return blockPdfResponse(this.media, association, blockId, mode, false, slide, page);
  }

  @Get('articles/:id/gpx')
  @UseGuards(AccessGuard)
  gpx(@Param('id', ParseUUIDPipe) id: string) {
    return this.gpxFile(article(id));
  }

  @Get('articles/:articleId/blocks/:blockId/documents/:mediaId/:mode')
  @UseGuards(AccessGuard)
  @Header('Cache-Control', 'private, no-store')
  document(
    @Param('articleId', ParseUUIDPipe) articleId: string, @Param('blockId', ParseUUIDPipe) blockId: string,
    @Param('mediaId', ParseUUIDPipe) mediaId: string, @Param('mode') mode: string,
    @Query('page', new ParseIntPipe({ optional: true })) page?: number,
  ) {
    return this.documents.access(mediaId, mode, page, { owner: article(articleId), blockId });
  }

  @Get('association/blocks/:blockId/documents/:mediaId/:mode')
  @UseGuards(AccessGuard)
  @Header('Cache-Control', 'private, no-store')
  associationDocument(
    @Param('blockId', ParseUUIDPipe) blockId: string, @Param('mediaId', ParseUUIDPipe) mediaId: string,
    @Param('mode') mode: string, @Query('page', new ParseIntPipe({ optional: true })) page?: number,
  ) {
    return this.documents.access(mediaId, mode, page, { owner: association, blockId });
  }

  @Get('articles/:id/gpx/map')
  gpxMap(@Param('id', ParseUUIDPipe) id: string) {
    return this.trails.map(article(id));
  }

  @Get('articles/:id/blocks/:blockId/gpx/map')
  gpxBlockMap(@Param('id', ParseUUIDPipe) id: string, @Param('blockId', ParseUUIDPipe) blockId: string) {
    return this.trails.map(article(id), blockId);
  }

  @Get('association/blocks/:blockId/gpx/map')
  associationGpxMap(@Param('blockId', ParseUUIDPipe) blockId: string) {
    return this.trails.map(association, blockId);
  }

  @Get('association/blocks/:blockId/gpx')
  @UseGuards(AccessGuard)
  associationGpx(@Param('blockId', ParseUUIDPipe) blockId: string) {
    return this.gpxFile(association, blockId);
  }

  @Get('articles/:id/blocks/:blockId/gpx')
  @UseGuards(AccessGuard)
  gpxBlock(@Param('id', ParseUUIDPipe) id: string, @Param('blockId', ParseUUIDPipe) blockId: string) {
    return this.gpxFile(article(id), blockId);
  }

  private async gpxFile(owner: BlockOwner, blockId?: string) {
    const { stream, size, filename } = await this.trails.download(owner, blockId);
    return new StreamableFile(stream, {
      length: size,
      type: 'application/gpx+xml',
      // Nom actuel du média, nettoyé par gpxDownloadName puis encodé (repli ASCII et filename* UTF-8).
      disposition: pdfDisposition(filename, true),
    });
  }
}
