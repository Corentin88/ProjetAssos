import { Injectable } from '@nestjs/common';
import { RuntimeConfig } from '../config/runtime.module.js';

/**
 * - DISABLED : newsletter volontairement inactive (aucune nouvelle inscription proposée) ;
 * - SIMULATED : développement et E2E, fournisseur simulé sans aucun appel réseau ;
 * - INCOMPLETE : activée mais configuration invalide (inscriptions fermées, signalé en administration) ;
 * - READY : Resend configuré. Une panne temporaire de Resend ne change pas cet état : les inscriptions
 *   restent ouvertes et la synchronisation est retentée.
 */
export type NewsletterState = 'DISABLED' | 'SIMULATED' | 'INCOMPLETE' | 'READY';

const resendId = /^[A-Za-z0-9-]{1,100}$/;
const simpleEmail = /^[^\s@<>"]{1,64}@[^\s@<>"]{1,190}\.[A-Za-z]{2,}$/;
const flag = (name: string) => process.env[name]?.trim().toLowerCase() === 'true';

/**
 * Configuration de la newsletter. Contrairement à RuntimeConfig, une valeur absente ou invalide
 * ne bloque jamais le démarrage ni la publication : l'état est affiché dans l'administration et
 * les campagnes sont marquées « non envoyées » (aucun envoi rétroactif à l'activation).
 * Les valeurs secrètes ne sont jamais exposées : seule leur présence est rapportée.
 */
@Injectable()
export class NewsletterConfig {
  readonly enabled = flag('NEWSLETTER_ENABLED');
  /**
   * Fournisseur simulé (développement, E2E). La variable n'est transmise que par compose.yaml et
   * compose.e2e.yaml, jamais par compose.production.yaml ; l'envoi réel (NEWSLETTER_ENABLED) prévaut.
   */
  readonly simulation = flag('NEWSLETTER_SIMULATION');
  readonly apiKey = process.env.RESEND_API_KEY?.trim() || undefined;
  readonly segmentId = process.env.RESEND_SEGMENT_ID?.trim() || undefined;
  readonly topicId = process.env.RESEND_TOPIC_ID?.trim() || undefined;
  /** Compte Resend réservé au CAPSC : autorise la remise à zéro du désabonnement global. */
  readonly dedicatedAccount = flag('RESEND_DEDICATED_ACCOUNT');
  readonly fromEmail = process.env.NEWSLETTER_FROM_EMAIL?.trim() || undefined;
  readonly fromName = process.env.NEWSLETTER_FROM_NAME?.trim() || 'CAPSC d’Arches';
  readonly webhookSecret = process.env.RESEND_WEBHOOK_SECRET?.trim() || undefined;
  readonly apiUrl = (process.env.RESEND_API_URL?.trim() || 'https://api.resend.com').replace(/\/+$/, '');
  readonly campaignMaxAgeHours = Number(process.env.NEWSLETTER_CAMPAIGN_MAX_AGE_HOURS ?? 24);
  readonly issues: string[] = [];

  constructor(private readonly runtime: RuntimeConfig) {
    if (!this.enabled) return;
    const issue = (message: string) => this.issues.push(message);
    if (!this.apiKey?.startsWith('re_')) issue('Clé API Resend absente ou invalide (RESEND_API_KEY).');
    if (!this.segmentId || !resendId.test(this.segmentId)) issue('Segment Resend absent ou invalide (RESEND_SEGMENT_ID).');
    if (this.topicId && !resendId.test(this.topicId)) issue('Topic Resend invalide (RESEND_TOPIC_ID).');
    if (!this.fromEmail || !simpleEmail.test(this.fromEmail)) issue('Adresse d’expédition absente ou invalide (NEWSLETTER_FROM_EMAIL).');
    if (/[<>"\r\n]/.test(this.fromName) || this.fromName.length > 80) issue('Nom d’expéditeur invalide (NEWSLETTER_FROM_NAME).');
    if (!this.webhookSecret?.startsWith('whsec_')) issue('Secret de webhook absent ou invalide (RESEND_WEBHOOK_SECRET).');
    if (!Number.isInteger(this.campaignMaxAgeHours) || this.campaignMaxAgeHours < 1 || this.campaignMaxAgeHours > 168)
      issue('NEWSLETTER_CAMPAIGN_MAX_AGE_HOURS doit être un entier entre 1 et 168.');
    const api = URL.parse(this.apiUrl);
    if (!api || (api.protocol !== 'https:' && (runtime.production || api.protocol !== 'http:')))
      issue('URL de l’API Resend invalide (RESEND_API_URL).');
  }

  get state(): NewsletterState {
    if (!this.enabled) return this.simulation ? 'SIMULATED' : 'DISABLED';
    return this.issues.length ? 'INCOMPLETE' : 'READY';
  }

  /** Inscriptions ouvertes et campagnes traitées : configuration Resend valide ou simulation. */
  get active() {
    return this.state === 'READY' || this.state === 'SIMULATED';
  }

  get maxAgeMs() {
    const hours = Number.isInteger(this.campaignMaxAgeHours) ? this.campaignMaxAgeHours : 24;
    return Math.min(Math.max(hours, 1), 168) * 3_600_000;
  }

  /** Origine publique configurée : seule base des liens des e-mails (jamais l'en-tête Host). */
  get publicOrigin() {
    return this.runtime.frontOrigin;
  }

  /** Origine publique de l'API : images des articles servies par /api/v1/media. */
  get apiOrigin() {
    return this.runtime.apiOrigin;
  }

  /** Vue d'administration : aucune valeur secrète, seulement l'état. */
  summary() {
    return {
      state: this.state,
      simulation: this.state === 'SIMULATED',
      issues: this.issues,
      apiKeyConfigured: Boolean(this.apiKey),
      segmentConfigured: Boolean(this.segmentId),
      topicConfigured: Boolean(this.topicId),
      webhookConfigured: Boolean(this.webhookSecret),
      dedicatedAccount: this.dedicatedAccount,
      sender: this.fromEmail ? `${this.fromName} <${this.fromEmail}>` : null,
      campaignMaxAgeHours: this.maxAgeMs / 3_600_000,
    };
  }
}
