import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { NewsletterConfig } from './newsletter.config.js';

/**
 * Nature d'un échec du fournisseur, qui décide de la suite :
 * - REJECTED : refus définitif (validation, authentification, quota) : pas de nouvelle tentative ;
 * - RETRY : la requête n'a pas été traitée (429, connexion refusée) : nouvelle tentative sûre ;
 * - UNKNOWN : résultat inconnu (délai dépassé, erreur 5xx) : vérifier avant toute relance.
 */
export type ProviderFailure = 'REJECTED' | 'RETRY' | 'UNKNOWN';

export class NewsletterProviderError extends Error {
  constructor(
    readonly failure: ProviderFailure,
    /** Description courte sans donnée personnelle, conservée dans l'historique. */
    readonly summary: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(summary);
  }
}

export type BroadcastContent = { name: string; subject: string; html: string; text: string };
export type BroadcastStatus = 'draft' | 'scheduled' | 'queued' | 'sent' | 'canceled' | 'unknown';

/** Compteur de consommation Resend : `limit` vaut null quand l'offre ne fixe aucun plafond. */
export type UsageCounter = { used: number; limit: number | null; resetsAt?: string };
/**
 * Consommation de TOUTE l'équipe Resend (GET /usage), donc partagée avec les autres projets du
 * compte. Une rubrique absente ou illisible est omise : l'interface affiche « indisponible ».
 */
export type ResendUsage = {
  contacts?: UsageCounter;
  segments?: UsageCounter;
  emailsDaily?: UsageCounter;
  emailsMonthly?: UsageCounter;
};

/**
 * Interface minimale de diffusion : l'implémentation Resend et le simulateur des tests
 * la respectent. Aucune autre abstraction de fournisseur n'est prévue.
 */
export interface NewsletterProvider {
  /** Inscrit l'adresse confirmée dans le segment réservé au CAPSC. */
  subscribe(email: string): Promise<void>;
  /** Retire l'adresse du segment (le contact Resend n'est jamais supprimé). */
  unsubscribe(email: string): Promise<void>;
  /** Crée un Broadcast en brouillon (aucun envoi) et renvoie son identifiant. */
  createBroadcast(content: BroadcastContent): Promise<string>;
  sendBroadcast(id: string): Promise<void>;
  broadcastStatus(id: string): Promise<BroadcastStatus>;
  /**
   * Recherche d'un Broadcast déjà créé dont le nom commence par ce préfixe, dans le segment réservé
   * (réconciliation avant toute création : arrêt brutal entre la création et l'enregistrement,
   * restauration d'une sauvegarde antérieure).
   */
  findBroadcast(namePrefix: string): Promise<{ id: string; status: BroadcastStatus } | undefined>;
  /** Vérification ponctuelle de la configuration (lecture du segment). */
  verify(): Promise<void>;
  /** Consommation du compte, ou null si le fournisseur ne la fournit pas. */
  usage(): Promise<ResendUsage | null>;
}

export const NEWSLETTER_PROVIDER = Symbol('NEWSLETTER_PROVIDER');

const broadcastStatuses = new Set(['draft', 'scheduled', 'queued', 'sent', 'canceled']);
const asStatus = (value: unknown): BroadcastStatus =>
  typeof value === 'string' && broadcastStatuses.has(value) ? (value as BroadcastStatus) : 'unknown';
/** Pages de 100 Broadcasts parcourues au plus lors d'une réconciliation (l'ordre n'est pas documenté). */
const maxBroadcastPages = 10;

/** Lecture défensive d'un compteur de GET /usage : toute forme inattendue est ignorée. */
function counter(value: unknown): UsageCounter | undefined {
  const item = value as { used?: unknown; limit?: unknown; resets_at?: unknown } | null;
  if (!item || typeof item.used !== 'number' || !Number.isFinite(item.used)) return undefined;
  if (item.limit !== null && (typeof item.limit !== 'number' || !Number.isFinite(item.limit))) return undefined;
  const resetsAt = typeof item.resets_at === 'string' && Number.isFinite(Date.parse(item.resets_at)) ? item.resets_at : undefined;
  return { used: item.used, limit: item.limit, ...(resetsAt && { resetsAt }) };
}

export function parseUsage(payload: unknown): ResendUsage {
  const data = payload as { contacts?: unknown; segments?: unknown; emails?: { daily?: unknown; monthly?: unknown } } | undefined;
  const usage: ResendUsage = {
    contacts: counter(data?.contacts),
    segments: counter(data?.segments),
    emailsDaily: counter(data?.emails?.daily),
    emailsMonthly: counter(data?.emails?.monthly),
  };
  return Object.fromEntries(Object.entries(usage).filter(([, value]) => value)) as ResendUsage;
}
/** Espacement minimal entre deux appels : la limite Resend est de 10 requêtes/s par équipe, toutes clés confondues. */
const minimumSpacingMs = 250;

/**
 * Adaptateur Resend fondé sur fetch (API REST officielle, sans SDK : quelques appels JSON
 * suffisent et évitent une dépendance). Seules les API actuelles sont utilisées :
 * Contacts, Segments, Topics et Broadcasts (les Audiences, dépréciées, ne le sont pas).
 */
@Injectable()
export class ResendNewsletterProvider implements NewsletterProvider {
  private queue: Promise<unknown> = Promise.resolve();
  private lastCall = 0;

  constructor(private readonly config: NewsletterConfig) {}

  async subscribe(email: string) {
    const segmentId = this.config.segmentId!;
    const topicId = this.config.topicId;
    const contact = await this.request<{ unsubscribed?: boolean }>('GET', `/contacts/${encodeURIComponent(email)}`, undefined, true);
    if (!contact) {
      await this.request('POST', '/contacts', {
        email,
        unsubscribed: false,
        segments: [{ id: segmentId }],
        ...(topicId && { topics: [{ id: topicId, subscription: 'opt_in' }] }),
      });
      return;
    }
    if (contact.unsubscribed) {
      // Le désabonnement global concerne toutes les diffusions de l'équipe Resend : sur un compte
      // partagé (portfolio), il n'est jamais levé ; seul un compte dédié au CAPSC le permet.
      if (!this.config.dedicatedAccount)
        throw new NewsletterProviderError('REJECTED', 'Contact désabonné de toutes les diffusions du compte Resend partagé.');
      await this.request('PATCH', `/contacts/${encodeURIComponent(email)}`, { unsubscribed: false });
    }
    await this.request('POST', `/contacts/${encodeURIComponent(email)}/segments/${segmentId}`, {});
    // Corps attendu par Resend : un tableau JSON de préférences, pas un objet.
    if (topicId) await this.request('PATCH', `/contacts/${encodeURIComponent(email)}/topics`, [{ id: topicId, subscription: 'opt_in' }]);
  }

  async unsubscribe(email: string) {
    const topicId = this.config.topicId;
    await this.request('DELETE', `/contacts/${encodeURIComponent(email)}/segments/${this.config.segmentId!}`, undefined, true);
    if (topicId)
      await this.request('PATCH', `/contacts/${encodeURIComponent(email)}/topics`, [{ id: topicId, subscription: 'opt_out' }], true);
  }

  async createBroadcast(content: BroadcastContent) {
    const result = await this.request<{ id?: unknown }>('POST', '/broadcasts', {
      segment_id: this.config.segmentId,
      ...(this.config.topicId && { topic_id: this.config.topicId }),
      from: `${this.config.fromName} <${this.config.fromEmail}>`,
      name: content.name,
      subject: content.subject,
      html: content.html,
      text: content.text,
      send: false,
    });
    if (typeof result?.id !== 'string' || !result.id) throw new NewsletterProviderError('UNKNOWN', 'Réponse Resend sans identifiant de Broadcast.');
    return result.id;
  }

  async sendBroadcast(id: string) {
    await this.request('POST', `/broadcasts/${encodeURIComponent(id)}/send`, {});
  }

  async broadcastStatus(id: string): Promise<BroadcastStatus> {
    const result = await this.request<{ status?: unknown }>('GET', `/broadcasts/${encodeURIComponent(id)}`);
    return asStatus(result?.status);
  }

  async findBroadcast(namePrefix: string) {
    type Page = { has_more?: unknown; data?: { id?: unknown; name?: unknown; segment_id?: unknown; status?: unknown }[] };
    let after: string | undefined;
    for (let page = 0; page < maxBroadcastPages; page++) {
      const query = `?limit=100${after ? `&after=${encodeURIComponent(after)}` : ''}`;
      const result = await this.request<Page>('GET', `/broadcasts${query}`);
      const items = Array.isArray(result?.data) ? result.data : [];
      // Le nom seul ne suffit pas sur un compte partagé : le segment réservé doit aussi correspondre.
      const found = items.find((item) =>
        typeof item.name === 'string' && item.name.startsWith(namePrefix) && item.segment_id === this.config.segmentId && typeof item.id === 'string');
      if (found) return { id: found.id as string, status: asStatus(found.status) };
      const last = items.at(-1)?.id;
      if (result?.has_more !== true || typeof last !== 'string') return undefined;
      after = last;
    }
    // Historique trop long pour prouver l'absence de doublon : aucune création à l'aveugle.
    throw new NewsletterProviderError('UNKNOWN', 'Historique des Broadcasts trop long pour vérifier l’absence de doublon.');
  }

  async verify() {
    await this.request('GET', `/segments/${encodeURIComponent(this.config.segmentId!)}`);
  }

  async usage() {
    return parseUsage(await this.request('GET', '/usage'));
  }

  /** Appels sérialisés et espacés : un seul processus API, pas de rafale au-delà de la limite Resend. */
  private request<T>(method: string, path: string, body?: unknown, allowNotFound = false): Promise<T | undefined> {
    const run = this.queue.then(async () => {
      const wait = this.lastCall + minimumSpacingMs - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      this.lastCall = Date.now();
      return this.call<T>(method, path, body, allowNotFound);
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async call<T>(method: string, path: string, body: unknown, allowNotFound: boolean): Promise<T | undefined> {
    const url = new URL(this.config.apiUrl + path);
    // Garde-fou : aucun appel réel à Resend pendant les tests automatisés.
    if (process.env.VITEST && url.hostname.endsWith('resend.com'))
      throw new NewsletterProviderError('REJECTED', 'Appel réel à Resend interdit pendant les tests.');
    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${this.config.apiKey}`,
          'Content-Type': 'application/json',
          'User-Agent': 'projetassos-newsletter',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
        redirect: 'error',
      });
    } catch (error) {
      const code = (error as { cause?: { code?: string } })?.cause?.code;
      // Connexion impossible : la requête n'a pas atteint Resend. Sinon (délai, coupure), résultat inconnu.
      if (code && ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'].includes(code))
        throw new NewsletterProviderError('RETRY', 'Resend injoignable.');
      throw new NewsletterProviderError('UNKNOWN', 'Pas de réponse de Resend dans le délai imparti.');
    }
    if (response.status === 404 && allowNotFound) return undefined;
    if (response.ok) return (await response.json().catch(() => undefined)) as T | undefined;
    const payload = (await response.json().catch(() => undefined)) as { name?: unknown } | undefined;
    // Seul le code d'erreur symbolique est conservé : le message peut contenir des données.
    const name = typeof payload?.name === 'string' && /^[a-z_]{1,60}$/.test(payload.name) ? `, ${payload.name}` : '';
    const summary = `Resend : HTTP ${response.status}${name}.`;
    if (response.status === 429) {
      const retry = Number(response.headers.get('retry-after'));
      throw new NewsletterProviderError('RETRY', summary, Number.isFinite(retry) && retry > 0 ? Math.min(retry, 3600) : undefined);
    }
    throw new NewsletterProviderError(response.status >= 500 ? 'UNKNOWN' : 'REJECTED', summary);
  }
}

/**
 * Fournisseur simulé (NEWSLETTER_SIMULATION, développement et E2E) : aucun appel réseau, aucun
 * courriel. Les parcours d'abonnement et de campagne restent testables de bout en bout.
 */
@Injectable()
export class SimulatedNewsletterProvider implements NewsletterProvider {
  private readonly logger = new Logger('NewsletterSimulation');
  private readonly broadcasts = new Map<string, { name: string; status: BroadcastStatus }>();

  async subscribe() {}

  async unsubscribe() {}

  async createBroadcast(content: BroadcastContent) {
    const id = `simulation-${randomUUID()}`;
    this.broadcasts.set(id, { name: content.name, status: 'draft' });
    return id;
  }

  async sendBroadcast(id: string) {
    const broadcast = this.broadcasts.get(id);
    if (broadcast) broadcast.status = 'sent';
    this.logger.log('Simulation : annonce marquée envoyée, aucun courriel ni appel à Resend.');
  }

  async broadcastStatus(id: string) {
    return this.broadcasts.get(id)?.status ?? 'unknown';
  }

  async findBroadcast(namePrefix: string) {
    for (const [id, broadcast] of this.broadcasts) if (broadcast.name.startsWith(namePrefix)) return { id, status: broadcast.status };
    return undefined;
  }

  async verify() {}

  async usage() {
    return null;
  }
}
