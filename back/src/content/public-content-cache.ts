import {
  CallHandler,
  ExecutionContext,
  Global,
  Injectable,
  Module,
  NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import { finalize } from 'rxjs';

/** Durée maximale pendant laquelle un visiteur peut recevoir un instantané public déjà calculé. */
export const publicContentTtlMs = 5_000;

/**
 * L'instantané public est identique pour tous les visiteurs. Les requêtes simultanées partagent
 * un seul calcul, puis le résultat est réutilisé brièvement. Les écritures d'administration
 * invalident immédiatement le cache ; la publication programmée attend au plus la durée de vie.
 */
@Injectable()
export class PublicContentCache {
  private entry?: { generation: number; expires: number; value: Promise<unknown> };
  private generation = 0;

  get<T>(load: () => Promise<T>): Promise<T> {
    const now = performance.now();
    if (this.entry && this.entry.generation === this.generation && this.entry.expires > now)
      return this.entry.value as Promise<T>;
    const generation = this.generation;
    const entry = { generation, expires: Infinity, value: load() as Promise<unknown> };
    this.entry = entry;
    entry.value.then(
      () => { entry.expires = performance.now() + publicContentTtlMs; },
      () => { if (this.entry === entry) this.entry = undefined; },
    );
    return entry.value as Promise<T>;
  }

  invalidate() {
    // Un calcul lancé avant l'écriture ne sera plus servi après sa fin.
    this.generation++;
    this.entry = undefined;
  }
}

/** Invalide l'instantané public après toute requête d'écriture du contrôleur, réussie ou non. */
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
