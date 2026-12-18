import {
  NewsletterProviderError,
  type BroadcastContent,
  type BroadcastStatus,
  type NewsletterProvider,
  type ProviderFailure,
  type ResendUsage,
} from '../../src/newsletter/newsletter-provider.js';

type Operation = keyof NewsletterProvider;

/**
 * Simulateur Resend déterministe pour les tests : aucun appel réseau, état en mémoire.
 * Les échecs sont programmés opération par opération (`failNext`) pour rejouer les cas réels :
 * refus définitif, requête non traitée (429) ou résultat inconnu (délai dépassé).
 */
export class FakeNewsletterProvider implements NewsletterProvider {
  readonly segment = new Set<string>();
  readonly broadcasts = new Map<string, { content: BroadcastContent; status: BroadcastStatus; sends: number }>();
  readonly calls: { operation: Operation; argument?: string }[] = [];
  private readonly failures = new Map<Operation, { failure: ProviderFailure; afterEffect: boolean }[]>();
  private sequence = 0;

  /** Programme un échec ; `afterEffect` simule une coupure après traitement par Resend. */
  failNext(operation: Operation, failure: ProviderFailure, afterEffect = false) {
    this.failures.set(operation, [...(this.failures.get(operation) ?? []), { failure, afterEffect }]);
  }

  reset() {
    this.segment.clear();
    this.broadcasts.clear();
    this.calls.length = 0;
    this.failures.clear();
    this.sequence = 0;
    this.usageResult = null;
  }

  count(operation: Operation) {
    return this.calls.filter(call => call.operation === operation).length;
  }

  async subscribe(email: string) {
    await this.run('subscribe', email, () => this.segment.add(email));
  }

  async unsubscribe(email: string) {
    await this.run('unsubscribe', email, () => this.segment.delete(email));
  }

  async createBroadcast(content: BroadcastContent) {
    return this.run('createBroadcast', content.subject, () => {
      const id = `broadcast-${++this.sequence}`;
      this.broadcasts.set(id, { content, status: 'draft', sends: 0 });
      return id;
    });
  }

  async sendBroadcast(id: string) {
    await this.run('sendBroadcast', id, () => {
      const broadcast = this.broadcasts.get(id);
      if (!broadcast || broadcast.status !== 'draft') throw new NewsletterProviderError('REJECTED', 'Resend : HTTP 422, validation_error.');
      broadcast.status = 'queued';
      broadcast.sends++;
    });
  }

  async broadcastStatus(id: string) {
    return this.run('broadcastStatus', id, () => this.broadcasts.get(id)?.status ?? 'unknown');
  }

  async findBroadcast(namePrefix: string) {
    return this.run('findBroadcast', namePrefix, () => {
      for (const [id, broadcast] of this.broadcasts)
        if (broadcast.content.name.startsWith(namePrefix)) return { id, status: broadcast.status };
      return undefined;
    });
  }

  async verify() {
    await this.run('verify', undefined, () => undefined);
  }

  /** Consommation renvoyée par GET /usage simulé (null : non fournie). */
  usageResult: ResendUsage | null = null;

  async usage() {
    return this.run('usage', undefined, () => this.usageResult);
  }

  private async run<T>(operation: Operation, argument: string | undefined, effect: () => T): Promise<T> {
    this.calls.push({ operation, argument });
    const planned = this.failures.get(operation)?.shift();
    if (planned && !planned.afterEffect) throw new NewsletterProviderError(planned.failure, `Échec simulé (${planned.failure}).`);
    const result = effect();
    if (planned) throw new NewsletterProviderError(planned.failure, `Échec simulé après traitement (${planned.failure}).`);
    return result;
  }
}
