import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { AdminArticlesController } from './admin-articles.controller.js';
import { AdminClassificationController } from './admin-classification.controller.js';
import { AdminMediaController, DocumentUploadLimit } from './admin-media.controller.js';
import { AdminTrailsController } from './admin-trails.controller.js';
import { ArticlesService } from './articles.service.js';
import { ClassificationService } from './classification.service.js';
import { ContentSnapshotService } from './content-snapshot.service.js';
import { DocumentsService } from './documents.service.js';
import { MediaService } from './media.service.js';
import { MediaReplacementService } from './media-replacement.js';
import { PageTextsController, PageTextsService } from './page-texts.js';
import { PublicArticlesService } from './public-articles.service.js';
import { PublicContentController } from './public-content.controller.js';
import { TrailsService } from './trails.js';

@Module({
  imports: [AuthModule],
  controllers: [
    PublicContentController,
    AdminArticlesController,
    AdminClassificationController,
    AdminMediaController,
    AdminTrailsController,
    PageTextsController,
  ],
  providers: [
    ArticlesService,
    MediaService,
    MediaReplacementService,
    TrailsService,
    ClassificationService,
    DocumentsService,
    DocumentUploadLimit,
    ContentSnapshotService,
    PublicArticlesService,
    PageTextsService,
  ],
  // Les blocs Randonnée de la page Association (module Communauté) lisent leurs aperçus GPX ici.
  exports: [TrailsService],
})
export class ContentModule {}
