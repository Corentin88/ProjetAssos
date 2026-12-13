import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Module,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AccountsService } from './accounts.service.js';
import { AuthModule } from '../auth/auth.module.js';
import {
  AccessGuard,
  AuthRateGuard,
  BrowserOriginGuard,
  CurrentUser,
  RoleGuard,
  Roles,
} from '../auth/access.guard.js';
import {
  AccountListQuery,
  AdminProfileDto,
  ChangeRoleDto,
  ChangeStatusDto,
  ConfirmDto,
  EmailDto,
  InviteDto,
} from '../auth/auth.dto.js';
import type { Principal } from '../auth/session.service.js';

@Controller('users')
@UseGuards(AccessGuard, BrowserOriginGuard, RoleGuard, AuthRateGuard)
class UsersController {
  constructor(private readonly accounts: AccountsService) {}

  @Get()
  @Roles('ADMIN')
  list(@Query() query: AccountListQuery) {
    return this.accounts.list(query);
  }

  @Get(':id')
  @Roles('ADMIN')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.accounts.detail(id);
  }

  @Patch(':id')
  @Roles('ADMIN')
  edit(
    @CurrentUser() user: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminProfileDto,
  ) {
    return this.accounts.edit(user, id, dto);
  }

  @Delete(':id/avatar')
  @HttpCode(204)
  @Roles('ADMIN')
  avatar(
    @CurrentUser() user: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() _confirmation: ConfirmDto,
  ) {
    return this.accounts.resetAvatar(user, id);
  }

  @Delete('me')
  @HttpCode(204)
  deleteSelf(
    @CurrentUser() user: Principal,
    @Body() _confirmation: ConfirmDto,
  ) {
    return this.accounts.delete(user, user.userId);
  }

  @Post('invitations')
  @Roles('ADMIN')
  invite(@CurrentUser() user: Principal, @Body() dto: InviteDto) {
    return this.accounts.invite(user, dto);
  }

  @Post(':id/invitation/resend')
  @HttpCode(202)
  @Roles('ADMIN')
  resend(
    @CurrentUser() user: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.accounts.resendInvitation(user, id);
  }

  @Post(':id/email/change')
  @HttpCode(202)
  @Roles('ADMIN')
  email(
    @CurrentUser() user: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EmailDto,
  ) {
    return this.accounts.requestEmailChange(user, id, dto.email, true);
  }

  @Patch(':id/status')
  @HttpCode(204)
  @Roles('ADMIN')
  status(
    @CurrentUser() user: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeStatusDto,
  ) {
    return this.accounts.changeStatus(user, id, dto);
  }

  @Patch(':id/role')
  @HttpCode(204)
  @Roles('ADMIN')
  role(
    @CurrentUser() user: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeRoleDto,
  ) {
    return this.accounts.changeRole(user, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @Roles('ADMIN')
  delete(
    @CurrentUser() user: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() _confirmation: ConfirmDto,
  ) {
    return this.accounts.delete(user, id, true);
  }
}

@Module({ imports: [AuthModule], controllers: [UsersController] })
export class UsersModule {}
