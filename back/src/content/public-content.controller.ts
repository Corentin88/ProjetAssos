import { Controller, Get, Header, Param, ParseIntPipe, ParseUUIDPipe, Query, Req, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AccessGuard } from '../auth/access.guard.js';
import { ArticlesService } from './articles.service.js';
import { articlePdfResponse, mediaResponse } from './content-responses.js';
import { ContentSnapshotService } from './content-snapshot.service.js';
import { DocumentsService } from './documents.service.js';
import { MediaService } from './media.service.js';
import { pdfDisposition } from './pdf-document.js';
import { PublicContentCache } from './public-content-cache.js';
import { TrailsService } from './trails.js';

/** Lecture publique du contenu ; le GPX brut et les documents exigent une session (AccessGuard). */
@Controller()
export class PublicContentController {
  constructor(
    private readonly snapshots: ContentSnapshotService,
    private readonly articles: ArticlesService,
    private readonly media: MediaService,
    private readonly trails: TrailsService,
    private readonly cache: PublicContentCache,
    private readonly documents: DocumentsService,
  ) {}

  @Get('content')
  content() {
    return this.cache.get(() => this.snapshots.build(false));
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
