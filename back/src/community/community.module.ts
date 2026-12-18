import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ContentModule } from '../content/content.module.js';
import { AssociationController, AssociationService } from './association.js';
import {
  AdminCommentsController,
  CommentsController,
  CommentsService,
} from './comments.js';
import { AdminContactController, ContactController } from './contact.js';
import { NotificationsController } from './notifications.js';
import { HomeBannerController, HomeBannerService } from './home-banner.js';

@Module({
  imports: [AuthModule, ContentModule],
  controllers: [
    CommentsController,
    AdminCommentsController,
    NotificationsController,
    AssociationController,
    HomeBannerController,
    ContactController,
    AdminContactController,
  ],
  providers: [CommentsService, AssociationService, HomeBannerService],
})
export class CommunityModule {}
