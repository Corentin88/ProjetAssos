import {
  Body, Controller, Delete, Get, Header, HttpCode, Injectable, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Query, Req, Res,
  ServiceUnavailableException, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { defer, finalize } from 'rxjs';
import { AccessGuard, BrowserOriginGuard, CurrentUser, RoleGuard, Roles } from '../auth/access.guard.js';
import { ConfirmDto } from '../auth/auth.dto.js';
import type { Principal } from '../auth/session.service.js';
import { pdfMaxBytes } from '../config/runtime.module.js';
import { ImageUploadLimit, imageLimits } from '../image-input.js';
import { blockPdfResponse, mediaResponse, pdfResponse } from './content-responses.js';
import {
  MediaClassificationDto, MediaDto, MediaFolderDto, MediaLibraryQuery, MediaReplacementQuery, MoveMediaDto, NamedDto, ReplaceWithMediaDto,
} from './content.dto.js';
import { presentationMaxBytes } from './document-input.js';
import type { DocumentUpload } from './document-input.js';
import { DocumentsService } from './documents.service.js';
import { MediaService } from './media.service.js';
import { MediaReplacementService } from './media-replacement.js';
import type { PdfUpload } from './pdf-document.js';
import { InvalidatePublicContent } from './public-content-cache.js';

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

/**
 * Au plus deux imports documentaires simultanés pour tout le processus : chaque conversion mobilise un
 * worker coûteux en mémoire. Le fournisseur est un singleton du module : le compteur est partagé.
 */
@Injectable()
export class DocumentUploadLimit implements NestInterceptor {
  private active = 0;

  intercept(_context: ExecutionContext, next: CallHandler) {
    return defer(() => {
      if (this.active >= 2) throw new ServiceUnavailableException('Deux imports documentaires sont déjà en cours.');
      this.active++;
      return defer(() => next.handle()).pipe(finalize(() => { this.active--; }));
    });
  }
}

/**
 * Médiathèque d'administration : images, PDF, documents et dossiers.
 * L'ordre des routes compte : `media/move` est déclaré avant `media/:id`, sinon ParseUUIDPipe rejetterait « move ».
 */
@Controller('admin/content')
@UseGuards(AccessGuard, BrowserOriginGuard, RoleGuard)
@UseInterceptors(InvalidatePublicContent)
@Roles('ADMIN')
export class AdminMediaController {
  constructor(
    private readonly media: MediaService,
    private readonly documents: DocumentsService,
    private readonly replacement: MediaReplacementService,
  ) {}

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
    return blockPdfResponse(this.media, { kind: 'article', id }, blockId, mode, true, slide, page);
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

  @Get('media/:id/replacement')
  replacementPlan(@Param('id', ParseUUIDPipe) id: string, @Query() query: MediaReplacementQuery) {
    return this.replacement.plan(id, query.target);
  }

  @Post('media/:id/replace-with')
  @HttpCode(200)
  replaceWithMedia(@CurrentUser() actor: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReplaceWithMediaDto) {
    return this.replacement.replace(actor, id, dto.targetId, dto.expectedReferences);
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
