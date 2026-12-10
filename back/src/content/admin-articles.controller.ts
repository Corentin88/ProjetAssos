import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards, UseInterceptors } from '@nestjs/common';
import { AccessGuard, BrowserOriginGuard, CurrentUser, RoleGuard, Roles } from '../auth/access.guard.js';
import type { Principal } from '../auth/session.service.js';
import { ArticlesService } from './articles.service.js';
import { AdminArticlesQuery, ArticleActionDto, ArticleDto, CarouselDto } from './content.dto.js';
import { ContentSnapshotService } from './content-snapshot.service.js';
import { InvalidatePublicContent } from './public-content-cache.js';

/**
 * Administration des articles. Comme tous les contrôleurs `admin/content`, chaque écriture invalide le
 * cache du contenu public (InvalidatePublicContent) ; le rôle est revérifié en transaction par les services.
 */
@Controller('admin/content')
@UseGuards(AccessGuard, BrowserOriginGuard, RoleGuard)
@UseInterceptors(InvalidatePublicContent)
@Roles('ADMIN')
export class AdminArticlesController {
  constructor(
    private readonly snapshots: ContentSnapshotService,
    private readonly articles: ArticlesService,
  ) {}

  @Get()
  content(@Query('metadata') metadata?: string) {
    return this.snapshots.build(true, metadata === '1');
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
}
