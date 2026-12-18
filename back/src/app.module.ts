import { Module } from '@nestjs/common';
import { AdminModule } from './admin/admin.module.js';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AuthModule } from './auth/auth.module.js';
import { HttpRequestLimit } from './auth/request-limit.js';
import { RuntimeModule } from './config/runtime.module.js';
import { ContentModule } from './content/content.module.js';
import { DataRetentionService } from './data-retention.service.js';
import { PublicContentCacheModule } from './content/public-content-cache.js';
import { CommunityModule } from './community/community.module.js';
import { DecorationsModule } from './decorations/decorations.js';
import { HealthController } from './health.controller.js';
import { NewsletterModule } from './newsletter/newsletter.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { ProfilesModule } from './profiles/profiles.module.js';
import { UsersModule } from './users/users.module.js';

@Module({
  imports: [
    RuntimeModule,
    PrismaModule,
    PublicContentCacheModule,
    AuthModule,
    UsersModule,
    ProfilesModule,
    ContentModule,
    CommunityModule,
    AdminModule,
    DecorationsModule,
    NewsletterModule,
  ],
  controllers: [AppController, HealthController],
  providers: [AppService, HttpRequestLimit, DataRetentionService],
})
export class AppModule {}
