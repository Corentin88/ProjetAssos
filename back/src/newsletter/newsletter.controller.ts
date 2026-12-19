import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  ServiceUnavailableException,
  UseGuards,
  type RawBodyRequest,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsString, Matches, MaxLength, ValidateIf } from 'class-validator';
import type { Request } from 'express';
import {
  AccessGuard,
  BrowserOriginGuard,
  CurrentUser,
  NewsletterRateGuard,
  RoleGuard,
  Roles,
} from '../auth/access.guard.js';
import { normalizeEmail } from '../auth/auth.dto.js';
import { lockAdmin } from '../auth/admin-lock.js';
import { SessionService, type Principal } from '../auth/session.service.js';
import { PageQuery } from '../pagination.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { RequestLimit } from '../auth/request-limit.js';
import { NewsletterConfig } from './newsletter.config.js';
import { NEWSLETTER_PROVIDER, NewsletterProviderError, type NewsletterProvider } from './newsletter-provider.js';
import { NewsletterSettingsDto, NewsletterSettingsService } from './newsletter-settings.service.js';
import { NewsletterSubscriptionsService, type AdminAuthorization } from './newsletter-subscriptions.service.js';
import { NewsletterWorker } from './newsletter.worker.js';
import { verifySvixSignature } from './svix.js';

export class NewsletterSubscribeDto {
  @Transform(({ value }) => (typeof value === 'string' ? normalizeEmail(value) : value))
  @IsEmail()
  @MaxLength(254)
  email: string;
}

export class NewsletterConfirmDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  token: string;
}

export class NewsletterSubscriptionsQuery extends PageQuery {
  @ValidateIf((_query, value) => value !== undefined)
  @IsIn(['PENDING', 'ACTIVE', 'UNSUBSCRIBED'])
  status?: 'PENDING' | 'ACTIVE' | 'UNSUBSCRIBED';

  @ValidateIf((_query, value) => value !== undefined)
  @IsString()
  @MaxLength(254)
  q?: string;
}

/** Réponse identique que l'adresse soit nouvelle, en attente ou déjà abonnée (aucune énumération). */
export const subscribeMessage =
  'Si votre adresse n’est pas déjà abonnée, vous allez recevoir un e-mail pour confirmer votre abonnement.';

@Controller('newsletter')
export class NewsletterController {
  constructor(private readonly subscriptions: NewsletterSubscriptionsService) {}

  /** Le site n'affiche les formulaires d'abonnement que si les inscriptions sont ouvertes. */
  @Get('availability')
  availability() {
    return { available: this.subscriptions.available };
  }

  @Post('subscriptions')
  @HttpCode(202)
  @UseGuards(BrowserOriginGuard, NewsletterRateGuard)
  async subscribe(@Body() dto: NewsletterSubscribeDto) {
    await this.subscriptions.request(dto.email);
    return { message: subscribeMessage };
  }

  @Post('confirm')
  @HttpCode(200)
  @UseGuards(BrowserOriginGuard, NewsletterRateGuard)
  async confirm(@Body() dto: NewsletterConfirmDto) {
    await this.subscriptions.confirm(dto.token);
    return { confirmed: true };
  }

  @Get('me')
  @UseGuards(AccessGuard)
  me(@CurrentUser() principal: Principal) {
    return this.subscriptions.accountStatus(principal.userId);
  }

  @Post('me')
  @HttpCode(200)
  @UseGuards(AccessGuard, BrowserOriginGuard, NewsletterRateGuard)
  subscribeMe(@CurrentUser() principal: Principal) {
    return this.subscriptions.subscribeAccount(principal.userId);
  }

  @Delete('me')
  @UseGuards(AccessGuard, BrowserOriginGuard)
  unsubscribeMe(@CurrentUser() principal: Principal) {
    return this.subscriptions.unsubscribeAccount(principal.userId);
  }
}

/**
 * Webhooks Resend (appel de serveur à serveur, sans cookie ni origine de navigateur) :
 * signature Svix vérifiée sur le corps brut, horodatage borné, identifiant d'événement
 * enregistré une seule fois (rejeu et doublons sans effet), traitement idempotent.
 */
@Controller('newsletter/webhooks')
export class NewsletterWebhookController {
  constructor(
    private readonly config: NewsletterConfig,
    private readonly prisma: PrismaService,
    private readonly subscriptions: NewsletterSubscriptionsService,
  ) {}

  @Post('resend')
  @HttpCode(200)
  async resend(@Req() request: RawBodyRequest<Request>) {
    const secret = this.config.webhookSecret;
    if (!secret) throw new ServiceUnavailableException();
    const headers = {
      id: request.get('svix-id'),
      timestamp: request.get('svix-timestamp'),
      signature: request.get('svix-signature'),
    };
    if (!request.rawBody || !verifySvixSignature(secret, headers, request.rawBody)) throw new ForbiddenException();
    const event = request.body as {
      type?: unknown;
      created_at?: unknown;
      data?: { email?: unknown; unsubscribed?: unknown; topics?: unknown };
    };
    // contact.topics.updated ne liste que les Topics modifiés : seul un retrait du Topic CAPSC compte.
    const topics = Array.isArray(event?.data?.topics) ? (event.data.topics as { id?: unknown; subscription?: unknown }[]) : [];
    const leftTopic = Boolean(this.config.topicId) && topics.some((topic) => topic?.id === this.config.topicId && topic?.subscription === 'opt_out');
    const createdAt = typeof event?.created_at === 'string' ? new Date(event.created_at) : new Date(Number(headers.timestamp) * 1000);
    const email = typeof event?.data?.email === 'string' ? normalizeEmail(event.data.email) : '';
    await this.prisma.$transaction(async (tx) => {
      const inserted = await tx.$executeRaw`
        INSERT INTO newsletter_webhook_events (id) VALUES (${headers.id}) ON CONFLICT (id) DO NOTHING`;
      if (!inserted || !email || typeof event.type !== 'string' || !Number.isFinite(createdAt.getTime())) return;
      await this.subscriptions.applyContactEvent(tx, {
        type: event.type,
        createdAt,
        email,
        unsubscribed: event.type === 'contact.topics.updated' ? leftTopic : event.data?.unsubscribed === true,
      });
    });
    return { received: true };
  }
}

@Controller('admin/newsletter')
@UseGuards(AccessGuard, BrowserOriginGuard, RoleGuard)
@Roles('ADMIN')
export class AdminNewsletterController {
  /** Vérification de configuration : un appel Resend au plus toutes les 10 secondes. */
  private readonly checks = new RequestLimit(1, 1, 10_000);

  constructor(
    private readonly subscriptions: NewsletterSubscriptionsService,
    private readonly worker: NewsletterWorker,
    private readonly config: NewsletterConfig,
    private readonly settings: NewsletterSettingsService,
    @Inject(NEWSLETTER_PROVIDER) private readonly provider: NewsletterProvider,
    private readonly sessions: SessionService,
  ) {}

  /** Rôle et session de l'administrateur revérifiés sous verrou, dans la transaction de l'écriture. */
  private admin(principal: Principal): AdminAuthorization {
    return tx => lockAdmin(tx, this.sessions, principal);
  }

  /** Paramètres d'envoi : mode (immédiat ou récapitulatif hebdomadaire), jour et heure de Paris. */
  @Get('settings')
  sendSettings() {
    return this.settings.get();
  }

  @Put('settings')
  updateSendSettings(@CurrentUser() principal: Principal, @Body() body: NewsletterSettingsDto) {
    return this.settings.update(principal, body);
  }

  @Get('stats')
  stats() {
    return this.subscriptions.stats();
  }

  @Get('subscriptions')
  list(@Query() query: NewsletterSubscriptionsQuery) {
    return this.subscriptions.list(query);
  }

  @Post('subscriptions/:id/unsubscribe')
  @HttpCode(204)
  async unsubscribe(@CurrentUser() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    await this.subscriptions.adminUnsubscribe(principal.userId, id, this.admin(principal));
  }

  @Post('subscriptions/:id/sync')
  @HttpCode(204)
  async resync(@CurrentUser() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    await this.subscriptions.adminResync(principal.userId, id, this.admin(principal));
  }

  @Get('campaigns')
  campaigns(@Query() query: PageQuery) {
    return this.worker.campaigns(query);
  }

  @Post('campaigns/:id/retry')
  @HttpCode(204)
  async retry(@CurrentUser() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    await this.worker.retry(principal.userId, id, this.admin(principal));
  }

  @Get('config')
  configuration() {
    return this.config.summary();
  }

  /**
   * Vérification à la demande (aucune interrogation périodique) : connexion, segment, puis consommation
   * du compte. Une consommation indisponible n'invalide pas la vérification ni la newsletter.
   */
  @Post('config/check')
  @HttpCode(200)
  async check() {
    const checkedAt = new Date().toISOString();
    if (!this.config.active) return { ok: false, message: 'Configuration incomplète ou newsletter désactivée.', checkedAt, usage: null };
    if (this.checks.retryAfter('check'))
      return { ok: false, message: 'Vérification déjà effectuée il y a moins de 10 secondes.', checkedAt, usage: null };
    const reason = (error: unknown) => (error instanceof NewsletterProviderError ? error.summary : 'Vérification impossible.');
    try {
      await this.provider.verify();
    } catch (error) {
      return { ok: false, message: reason(error), checkedAt, usage: null };
    }
    const message = this.config.state === 'SIMULATED' ? 'Mode simulation : aucun appel à Resend.' : 'Resend répond et le segment configuré existe.';
    try {
      const usage = await this.provider.usage();
      return { ok: true, message, checkedAt, usage, ...(!usage && { usageMessage: 'Consommation non fournie en simulation.' }) };
    } catch (error) {
      return { ok: true, message, checkedAt, usage: null, usageMessage: `Consommation indisponible (${reason(error)})` };
    }
  }
}
