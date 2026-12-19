import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  Injectable,
  type OnModuleDestroy,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import type { UserRole } from '../../generated/prisma/client.js';
import { RuntimeConfig } from '../config/runtime.module.js';
import { RequestLimit } from './request-limit.js';
import { SessionService } from './session.service.js';
import type { Principal } from './session.service.js';

type AuthenticatedRequest = Request & { principal: Principal };
export const rolesMetadata = 'allowedRoles';

export const Roles = (...roles: UserRole[]) =>
  SetMetadata(rolesMetadata, roles);

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<AuthenticatedRequest>().principal,
);

/**
 * Authentifie la requête par le jeton d'accès `Authorization: Bearer`. SessionService.authenticate relit
 * la session et le compte en base : un JWT encore valide ne suffit pas si la session a été révoquée.
 * Le principal obtenu est exposé aux contrôleurs par @CurrentUser().
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(private readonly sessions: SessionService) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    request.principal = await this.sessions.authenticate(
      request.get('authorization'),
    );
    return true;
  }
}

/**
 * Filtre d'entrée sur le rôle déclaré par @Roles(). À placer après AccessGuard, qui fournit le principal.
 * Les écritures sensibles revérifient le rôle en transaction (voir admin-lock.ts).
 */
@Injectable()
export class RoleGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext) {
    const roles = this.reflector.getAllAndOverride<UserRole[]>(rolesMetadata, [
      context.getHandler(),
      context.getClass(),
    ]);
    const { principal } = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();
    if (roles?.length && (!principal || !roles.includes(principal.role)))
      throw new ForbiddenException();
    return true;
  }
}

/**
 * Protection CSRF des requêtes qui modifient l'état. Le cookie de renouvellement est envoyé automatiquement
 * par le navigateur (SameSite=Lax) : une page tierce ne doit pas pouvoir déclencher /auth/refresh ou une
 * écriture. Seules les origines du front et de l'API sont admises ; une requête inter-sites sans en-tête
 * Origin est aussi refusée. Les clients hors navigateur (sans Origin ni Sec-Fetch-Site) restent acceptés,
 * car ils ne portent pas le cookie d'un utilisateur à son insu.
 */
@Injectable()
export class BrowserOriginGuard implements CanActivate {
  constructor(private readonly config: RuntimeConfig) {}

  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>();
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return true;
    const origin = request.get('origin');
    if (
      (origin &&
        origin !== this.config.frontOrigin &&
        origin !== this.config.apiOrigin) ||
      (request.get('sec-fetch-site') === 'cross-site' && !origin)
    ) {
      throw new ForbiddenException();
    }
    return true;
  }
}

/** Quota par adresse IP (30 requêtes par minute) des routes d'authentification sensibles : connexion, renouvellement, mots de passe, Google. */
@Injectable()
export class AuthRateGuard implements CanActivate, OnModuleDestroy {
  private readonly limit = new RequestLimit(30);

  onModuleDestroy() {
    this.limit.clear();
  }

  canActivate(context: ExecutionContext) {
    return checkRequestQuota(context, address => this.limit.retryAfter(address));
  }
}

@Injectable()
export class RegistrationRateGuard implements CanActivate, OnModuleDestroy {
  private readonly byAddress = new RequestLimit(6);
  private readonly total = new RequestLimit(16, 1, 5_000);

  onModuleDestroy() {
    this.byAddress.clear();
    this.total.clear();
  }

  canActivate(context: ExecutionContext) {
    // Une IP déjà limitée ne dépense pas le budget partagé entre les autres clients.
    return checkRequestQuota(context, address =>
      this.byAddress.retryAfter(address) || this.total.retryAfter('registration'));
  }
}

/**
 * Newsletter (abonnement public, confirmation, demande depuis Mon compte) : 5 requêtes par minute et
 * par adresse IP, et 60 par minute au total, contre l'envoi massif d'e-mails de confirmation.
 */
@Injectable()
export class NewsletterRateGuard implements CanActivate, OnModuleDestroy {
  private readonly byAddress = new RequestLimit(5);
  private readonly total = new RequestLimit(60, 1);

  onModuleDestroy() {
    this.byAddress.clear();
    this.total.clear();
  }

  canActivate(context: ExecutionContext) {
    return checkRequestQuota(context, address =>
      this.byAddress.retryAfter(address) || this.total.retryAfter('newsletter'));
  }
}

function checkRequestQuota(context: ExecutionContext, retryAfter: (ip: string) => number) {
  const http = context.switchToHttp();
  const request = http.getRequest<Request>();
  const retry = retryAfter(request.ip ?? request.socket.remoteAddress ?? 'unknown');
  if (retry) {
    http.getResponse<Response>().setHeader('Retry-After', retry);
    throw new HttpException('', 429);
  }
  return true;
}
