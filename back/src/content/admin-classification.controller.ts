import { Body, ConflictException, Controller, Delete, HttpCode, Param, ParseUUIDPipe, Patch, Post, UseGuards, UseInterceptors } from '@nestjs/common';
import { AccessGuard, BrowserOriginGuard, CurrentUser, RoleGuard, Roles } from '../auth/access.guard.js';
import { ConfirmDto } from '../auth/auth.dto.js';
import type { Principal } from '../auth/session.service.js';
import { classification, ClassificationService } from './classification.service.js';
import { CategoryOrganizationDto, ClassificationDto } from './content.dto.js';
import { InvalidatePublicContent } from './public-content-cache.js';

/** Administration des catégories et des tags. */
@Controller('admin/content')
@UseGuards(AccessGuard, BrowserOriginGuard, RoleGuard)
@UseInterceptors(InvalidatePublicContent)
@Roles('ADMIN')
export class AdminClassificationController {
  constructor(private readonly classifications: ClassificationService) {}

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
}
