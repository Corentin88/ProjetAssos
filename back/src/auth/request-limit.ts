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

@Injectable()
export class HttpRequestLimit extends RequestLimit implements OnModuleDestroy {
  constructor() {
    super(180, 10_000);
  }

  onModuleDestroy() {
    this.clear();
  }
}
