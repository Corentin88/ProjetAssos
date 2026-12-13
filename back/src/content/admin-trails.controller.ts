import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AccessGuard, BrowserOriginGuard, CurrentUser, RoleGuard, Roles } from '../auth/access.guard.js';
import type { Principal } from '../auth/session.service.js';
import { searchAddress } from './location-search.js';
import { AddressSearchDto } from './map-blocks.dto.js';
import { InvalidatePublicContent } from './public-content-cache.js';
import { GpxUploadDto, gpxSizeLimit, parseGpxUpload, TrailsService } from './trails.js';

// Un champ texte facultatif : le nom affiché du GPX.
const gpxUploadOptions = {
  limits: { fileSize: gpxSizeLimit, files: 1, fields: 1, fieldSize: 4096, parts: 3 },
};

/** Administration des parcours GPX et recherche d'adresse pour les blocs de localisation. */
@Controller('admin/content')
@UseGuards(AccessGuard, BrowserOriginGuard, RoleGuard)
@UseInterceptors(InvalidatePublicContent)
@Roles('ADMIN')
export class AdminTrailsController {
  constructor(private readonly trails: TrailsService) {}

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
}
