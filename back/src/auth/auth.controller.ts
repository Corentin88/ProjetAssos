import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';
import { RuntimeConfig } from '../config/runtime.module.js';
import { httpErrorStatus } from '../http.js';
import { AccountsService } from '../users/accounts.service.js';
import {
  AccessGuard,
  AuthRateGuard,
  BrowserOriginGuard,
  CurrentUser,
  RegistrationRateGuard,
} from './access.guard.js';
import {
  ChangePasswordDto,
  CompletePasswordDto,
  EmailDto,
  GoogleStartDto,
  LoginDto,
  RegisterDto,
  TokenDto,
} from './auth.dto.js';
import { AuthService } from './auth.service.js';
import { GoogleAccountAlreadyLinkedError } from './google-account-already-linked.error.js';
import { googleFlowSeconds, GoogleService } from './google.service.js';
import { sendLinkPage } from './link-page.js';
import { SessionService } from './session.service.js';
import type { Principal } from './session.service.js';

/**
 * Jeton de renouvellement : opaque, en cookie HttpOnly (inaccessible au JavaScript, donc à une injection
 * de script), limité au chemin /api/v1/auth pour n'être envoyé qu'aux routes qui en ont besoin.
 * Seule son empreinte SHA-256 est stockée en base ; chaque renouvellement le remplace (rotation).
 */
const refreshCookie = 'projetassos_refresh';
/** État signé du parcours OAuth Google (state, PKCE), valable le temps de l'aller-retour chez Google. */
const googleCookie = 'projetassos_google';

function readCookie(request: Request, name: string) {
  const prefix = `${name}=`;
  return request.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix))
    ?.slice(prefix.length);
}

@Controller('auth')
@UseGuards(BrowserOriginGuard)
export class AuthController {
  private readonly cookie: CookieOptions;

  constructor(
    config: RuntimeConfig,
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    private readonly accounts: AccountsService,
    private readonly google: GoogleService,
  ) {
    this.frontOrigin = config.frontOrigin;
    this.cookie = {
      path: '/api/v1/auth',
      sameSite: 'lax',
      httpOnly: true,
      secure: config.apiOrigin.startsWith('https:'),
    };
  }

  private readonly frontOrigin: string;

  @Post('register')
  @UseGuards(RegistrationRateGuard)
  async register(
    @Body() dto: RegisterDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.deliver(response, await this.auth.register(dto));
  }

  @Post('login')
  @HttpCode(200)
  @UseGuards(AuthRateGuard)
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.deliver(response, await this.auth.login(dto));
  }

  /**
   * Échange le cookie de renouvellement contre un nouveau jeton d'accès et un nouveau cookie.
   * Un jeton déjà consommé révoque toute la session (détection de vol, voir SessionService.rotate).
   * En cas de 401, le cookie devenu inutile est effacé pour que le navigateur cesse de le présenter.
   */
  @Post('refresh')
  @HttpCode(200)
  @UseGuards(AuthRateGuard)
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const token = readCookie(request, refreshCookie);
    try {
      return await this.deliver(response, await this.sessions.rotate(token));
    } catch (error) {
      if (token && httpErrorStatus(error) === 401) this.clearRefresh(response);
      throw error;
    }
  }

  /** Signal d'activité réelle envoyé par le front ; il repousse l'échéance d'inactivité de la session. */
  @Post('activity')
  @HttpCode(204)
  @UseGuards(AccessGuard)
  activity(@CurrentUser() principal: Principal) {
    return this.sessions.recordActivity(principal);
  }

  @Get('session')
  @Header('Cache-Control', 'no-store')
  @UseGuards(AccessGuard)
  timing(@CurrentUser() principal: Principal) {
    return this.sessions.timing(principal);
  }

  @Get('sessions')
  @UseGuards(AccessGuard)
  list(@CurrentUser() principal: Principal) {
    return this.sessions.list(principal);
  }

  @Delete('sessions/others')
  @HttpCode(204)
  @UseGuards(AccessGuard)
  async revokeOthers(@CurrentUser() principal: Principal) {
    await this.sessions.revokeFromPrincipal(principal, { except: principal.sessionId });
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  @UseGuards(AccessGuard)
  async revoke(
    @CurrentUser() principal: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.sessions.revokeFromPrincipal(principal, id);
    if (id === principal.sessionId) this.clearRefresh(response);
  }

  @Post('logout')
  @HttpCode(204)
  logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return this.endSession(request, response, false);
  }

  @Post('logout-all')
  @HttpCode(204)
  logoutAll(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return this.endSession(request, response, true);
  }

  private async endSession(request: Request, response: Response, all: boolean) {
    try {
      const principal = await this.sessions.authenticate(request.get('authorization'));
      await this.sessions.revokeFromPrincipal(principal, all ? undefined : principal.sessionId);
    } catch (error) {
      // Même si la session a expiré entre le clic et la requête, le navigateur doit oublier son cookie.
      if (httpErrorStatus(error) === 401 && readCookie(request, refreshCookie)) this.clearRefresh(response);
      throw error;
    }
    this.clearRefresh(response);
  }

  @Post('password/change')
  @HttpCode(204)
  @UseGuards(AccessGuard, AuthRateGuard)
  async changePassword(
    @CurrentUser() principal: Principal,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.auth.changePassword(principal, dto);
    this.clearRefresh(response);
  }

  @Post('password/forgot')
  @HttpCode(202)
  @UseGuards(AuthRateGuard)
  requestReset(@Body() dto: EmailDto) {
    return this.accounts.requestReset(dto.email);
  }

  @Post('password/reset')
  @HttpCode(204)
  @UseGuards(AuthRateGuard)
  completeReset(@Body() dto: CompletePasswordDto) {
    return this.accounts.completePassword('PASSWORD_RESET', dto);
  }

  @Post('password/setup/request')
  @HttpCode(202)
  @UseGuards(AccessGuard, AuthRateGuard)
  requestFirstPassword(@CurrentUser() principal: Principal) {
    return this.accounts.requestFirstPassword(principal);
  }

  @Post('password/setup')
  @HttpCode(204)
  @UseGuards(AuthRateGuard)
  completeFirstPassword(@Body() dto: CompletePasswordDto) {
    return this.accounts.completePassword('FIRST_PASSWORD', dto);
  }

  @Post('invitations/complete')
  @HttpCode(204)
  @UseGuards(AuthRateGuard)
  completeInvitation(@Body() dto: CompletePasswordDto) {
    return this.accounts.completePassword('INVITATION', dto);
  }

  @Post('email/change')
  @HttpCode(202)
  @UseGuards(AccessGuard, AuthRateGuard)
  requestEmail(@CurrentUser() principal: Principal, @Body() dto: EmailDto) {
    return this.accounts.requestEmailChange(
      principal,
      principal.userId,
      dto.email,
    );
  }

  @Post('email/confirm')
  @HttpCode(204)
  @UseGuards(AuthRateGuard)
  confirmEmail(@Body() dto: TokenDto) {
    return this.accounts.confirmEmail(dto.token);
  }

  @Get('link/:kind')
  link(@Param('kind') kind: string, @Res() response: Response) {
    sendLinkPage(response, kind, this.frontOrigin);
  }

  @Post('google/start')
  @HttpCode(200)
  @UseGuards(AuthRateGuard)
  startGoogle(
    @Body() dto: GoogleStartDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.googleFlow(response, undefined, dto?.rememberMe, dto?.newsletter);
  }

  @Post('google/link')
  @HttpCode(200)
  @UseGuards(AccessGuard, AuthRateGuard)
  linkGoogle(
    @CurrentUser() principal: Principal,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.googleFlow(response, principal);
  }

  /**
   * Retour de Google. Le cookie de parcours est effacé dans tous les cas (usage unique).
   * Ouverte par une navigation, la route répond par des redirections vers le front (succès, annulation,
   * échec, compte déjà lié) ; un client JSON reçoit l'erreur HTTP d'origine.
   */
  @Get('google/callback')
  @UseGuards(AuthRateGuard)
  async callback(
    @Req() request: Request,
    @Res() response: Response,
    @Query('code') code: unknown,
    @Query('state') state: unknown,
    @Query('error') providerError: unknown,
  ) {
    response.vary('Accept');
    response.clearCookie(googleCookie, this.cookie);
    let session: Awaited<ReturnType<GoogleService['finish']>>;
    try {
      if (typeof providerError === 'string') {
        await this.google.verifyFlow(readCookie(request, googleCookie), state);
        response.redirect(303, `${this.frontOrigin}/#/connexion?google=annule`);
        return;
      }
      session = await this.google.finish(
        readCookie(request, googleCookie),
        code,
        state,
      );
    } catch (error) {
      // Le callback est ouvert par navigation HTML. En cas d’égalité, privilégier le contrat JSON.
      const status = httpErrorStatus(error);
      if (request.accepts(['json', 'html']) !== 'html') throw error;
      if (status === 401) {
        response.redirect(303, `${this.frontOrigin}/#/connexion?google=echec`);
        return;
      }
      if (status !== 409) throw error;
      const reason =
        error instanceof GoogleAccountAlreadyLinkedError
          ? `?motif=${GoogleAccountAlreadyLinkedError.code}`
          : '';
      response.redirect(303, `${this.frontOrigin}/#/erreur/409${reason}`);
      return;
    }
    if (session)
      this.setRefresh(
        response,
        session.refreshToken,
        session.session,
      );
    response.redirect(
      303,
      `${this.frontOrigin}/#${session ? '/connexion' : '/mon-compte/securite'}?google=ok`,
    );
  }

  @Delete('google/link')
  @HttpCode(204)
  @UseGuards(AccessGuard, AuthRateGuard)
  async unlinkGoogle(
    @CurrentUser() principal: Principal,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (await this.google.unlink(principal)) this.clearRefresh(response);
  }

  private async deliver(
    response: Response,
    result: Awaited<ReturnType<SessionService['create']>>,
  ) {
    const access = await this.sessions.access(result.userId, result.session.id);
    this.setRefresh(response, result.refreshToken, result.session);
    return access;
  }

  private async googleFlow(response: Response, principal?: Principal, rememberMe = false, newsletter = false) {
    const { authorizationUrl, cookie } = await this.google.start(principal, rememberMe, newsletter);
    response.cookie(googleCookie, cookie, { ...this.cookie, maxAge: googleFlowSeconds * 1000 });
    return { authorizationUrl };
  }

  /**
   * Session classique : cookie de session, oublié à la fermeture du navigateur.
   * « Rester connecté » : cookie daté de l'échéance de la session en base.
   */
  private setRefresh(response: Response, token: string, session: { persistent: boolean; expiresAt: Date }) {
    response.cookie(refreshCookie, token, {
      ...this.cookie,
      ...(session.persistent ? { expires: session.expiresAt } : {}),
    });
  }

  private clearRefresh(response: Response) {
    response.clearCookie(refreshCookie, this.cookie);
  }
}
