import {
  CallHandler,
  ExecutionContext,
  Global,
  Injectable,
  Module,
  NestInterceptor,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { finalize } from 'rxjs';

/** Durée maximale pendant laquelle un visiteur peut recevoir une réponse publique déjà calculée. */
export const publicContentTtlMs = 5_000;
/** Nombre maximal de réponses conservées (recherches et pages distinctes) : les plus anciennes sortent. */
export const publicContentEntries = 200;

/** Réponse publique sérialisée une fois, avec son empreinte (ETag faible, conservée par la compression de Caddy). */
export interface PublicBody {
  body: string;
  etag: string;
}

/**
 * Les réponses du contenu public (données communes, accueil, pages de liste, recherches, détails)
 * sont identiques pour tous les visiteurs : aucune ne dépend de la session. Les requêtes simultanées
 * d'une même clé partagent un seul calcul, puis le résultat est réutilisé brièvement. Les écritures
 * d'administration invalident immédiatement toutes les clés ; la publication programmée et les
 * changements de nom public des auteurs attendent au plus la durée de vie.
 */
@Injectable()
export class PublicContentCache {
  private readonly entries = new Map<string, { generation: number; expires: number; value: Promise<PublicBody> }>();
  private generation = 0;

  get(key: string, load: () => Promise<unknown>): Promise<PublicBody> {
    const now = performance.now();
    const current = this.entries.get(key);
    if (current && current.generation === this.generation && current.expires > now) return current.value;
    const generation = this.generation;
    const entry = { generation, expires: Infinity, value: load().then(serialize) };
    this.entries.delete(key);
    this.entries.set(key, entry);
    if (this.entries.size > publicContentEntries) this.entries.delete(this.entries.keys().next().value!);
    entry.value.then(
      () => { entry.expires = performance.now() + publicContentTtlMs; },
      () => { if (this.entries.get(key) === entry) this.entries.delete(key); },
    );
    return entry.value;
  }

  invalidate() {
    // Un calcul lancé avant l'écriture ne sera plus servi après sa fin.
    this.generation++;
    this.entries.clear();
  }
}

function serialize(value: unknown): PublicBody {
  const body = JSON.stringify(value);
  return { body, etag: `W/"${createHash('sha256').update(body).digest('base64url').slice(0, 32)}"` };
}

/**
 * Envoie une réponse publique revalidable : `no-cache` impose une revalidation à chaque usage,
 * l'ETag permet une réponse 304 sans corps. Express compare `If-None-Match` (req.fresh) avec
 * l'ETag fourni et répond 304 sans recalculer ni resérialiser la réponse, déjà en cache.
 * Réservé aux réponses anonymes : aucune donnée personnelle ni réponse authentifiée.
 */
export function sendPublic(response: Response, { body, etag }: PublicBody) {
  response.set({ 'Cache-Control': 'no-cache', ETag: etag, 'Content-Type': 'application/json; charset=utf-8' });
  return body;
}

/** Invalide le contenu public après toute requête d'écriture du contrôleur, réussie ou non. */
@Injectable()
export class InvalidatePublicContent implements NestInterceptor {
  constructor(private readonly cache: PublicContentCache) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    const { method } = context.switchToHttp().getRequest<Request>();
    if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return next.handle();
    return next.handle().pipe(finalize(() => this.cache.invalidate()));
  }
}

@Global()
@Module({
  providers: [PublicContentCache, InvalidatePublicContent],
  exports: [PublicContentCache, InvalidatePublicContent],
})
export class PublicContentCacheModule {}
