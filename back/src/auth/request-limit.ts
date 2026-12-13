import { Injectable, type OnModuleDestroy } from '@nestjs/common';

/**
 * Quota en mémoire par clé (adresse IP ou clé globale), en fenêtres fixes de `windowMs`.
 * - Les fenêtres sont insérées dans l'ordre d'expiration : la purge s'arrête à la première fenêtre active.
 * - Au-delà de `maxAddresses` clés suivies, une nouvelle clé est refusée : la mémoire reste bornée
 *   même face à de très nombreuses adresses (le service se dégrade plutôt que de saturer).
 * - Propre à chaque instance de l'API et remis à zéro au redémarrage.
 */
export class RequestLimit {
  private readonly windows = new Map<string, { until: number; count: number }>();
  private timer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly limit: number,
    private readonly maxAddresses = 2000,
    private readonly windowMs = 60_000,
  ) {}

  retryAfter(address: string) {
    const now = performance.now();
    this.purgeExpired(now);
    let window = this.windows.get(address);
    if (!window) {
      if (this.windows.size >= this.maxAddresses) return Math.ceil(this.windowMs / 1000);
      window = { until: now + this.windowMs, count: 0 };
      this.windows.set(address, window);
      if (!this.timer) this.schedulePurge(now);
    }
    return ++window.count > this.limit ? Math.ceil((window.until - now) / 1000) : 0;
  }

  clear() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.windows.clear();
  }

  private purgeExpired(now: number) {
    // Les fenêtres fixes sont insérées dans l'ordre d'expiration.
    for (const [address, window] of this.windows) {
      if (window.until > now) break;
      this.windows.delete(address);
    }
  }

  private schedulePurge(now: number) {
    const first = this.windows.values().next().value;
    if (!first) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      const current = performance.now();
      this.purgeExpired(current);
      this.schedulePurge(current);
    }, Math.ceil(first.until - now));
    this.timer.unref();
  }
}

/**
 * Lectures d'images par identifiant : miniatures et fichiers de la médiathèque, images publiques et
 * leurs déclinaisons (conversions bornées séparément, voir image-variants.ts).
 * Ces requêtes, nombreuses mais peu coûteuses (ETag, miniatures en mémoire), ont leur propre quota
 * par IP pour ne pas épuiser le quota général de l'API. Une page de médiathèque déclenche jusqu'à
 * 24 lectures : 600 par minute couvrent environ 25 pages nouvelles par minute et par IP.
 * Les autres familles (authentification, inscription, imports, conversions) gardent leurs quotas propres.
 */
export const mediaReadPath =
  /^\/(?:media\/[0-9a-f-]{36}(?:\/variants\/\d{1,4})?|admin\/content\/media\/[0-9a-f-]{36}\/(?:thumbnail|file))$/i;

@Injectable()
export class HttpRequestLimit implements OnModuleDestroy {
  private readonly general = new RequestLimit(180, 10_000);
  private readonly mediaReads = new RequestLimit(600, 10_000);

  /** `path` est relatif à /api/v1. Chaque requête n'est comptée que dans une seule famille. */
  retryAfter(address: string, method = 'GET', path = '') {
    return method === 'GET' && mediaReadPath.test(path)
      ? this.mediaReads.retryAfter(address)
      : this.general.retryAfter(address);
  }

  clear() {
    this.general.clear();
    this.mediaReads.clear();
  }

  onModuleDestroy() {
    this.clear();
  }
}
