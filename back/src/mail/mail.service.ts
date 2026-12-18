import {
  Injectable,
  Logger,
  Module,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createTransport } from 'nodemailer';
import { RuntimeConfig } from '../config/runtime.module.js';
import { mailLogoUrl } from './mail-layout.js';

export type ContactDelivery = 'SENT' | 'FAILED' | 'UNCERTAIN';

/** Relais de capture locaux (Mailpit, serveurs de test) : rien n'en sort. */
const localRelays = new Set(['mailpit', 'localhost', '127.0.0.1', '::1', '[::1]']);
/**
 * Domaines réservés aux exemples et aux tests (RFC 2606 et 6761) : ils ne reçoivent jamais de courriel.
 * Envoyés à un vrai relais, ils ne produisent qu'un rebond dans la boîte d'expédition.
 */
const reservedDomain = /(?:\.|^)(?:test|example|invalid|localhost)$|^example\.(?:com|net|org)$/i;

export const isLocalRelay = (url: URL) => localRelays.has(url.hostname.toLowerCase());

/**
 * Envoi des courriels transactionnels par SMTP (Mailpit en développement).
 * Service mutualisé : liens de compte, réponses de contact et confirmations
 * d'abonnement à la newsletter passent tous par ce transport unique.
 * Les campagnes de newsletter, elles, passent par Resend Broadcasts (simulées hors production).
 *
 * Garde-fous d'envoi réel :
 * - pendant les tests automatisés (Vitest), seul un relais local est accepté ;
 * - une adresse d'un domaine réservé (.test, example.com…) n'est jamais confiée à un relais réel.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transport;

  private readonly localRelay: boolean = false;

  constructor(private readonly config: RuntimeConfig) {
    if (config.smtpUrl && config.mailFrom) {
      const url = config.smtpUrl;
      this.localRelay = isLocalRelay(url);
      if (process.env.VITEST && !this.localRelay) throw new Error('Relais SMTP réel interdit pendant les tests automatisés.');
      const secure = url.protocol === 'smtps:';
      let auth;
      try {
        auth = url.username
          ? {
              user: decodeURIComponent(url.username),
              pass: decodeURIComponent(url.password),
            }
          : undefined;
      } catch {
        throw new Error('Identifiants SMTP mal encodés.');
      }
      this.transport = createTransport({
        host: url.hostname,
        port: Number(url.port || (secure ? 465 : 587)),
        secure,
        auth,
        connectionTimeout: 5000,
        greetingTimeout: 5000,
        socketTimeout: 10_000,
        requireTLS: config.production && !secure,
      });
    }
  }

  assertConfigured() {
    if (!this.transport) throw new ServiceUnavailableException();
  }

  /** Vrai si l'adresse peut être confiée au relais configuré (domaine réservé : relais local seulement). */
  private deliverable(email: string) {
    const domain = email.slice(email.lastIndexOf('@') + 1);
    if (this.localRelay || !reservedDomain.test(domain)) return true;
    this.logger.warn('Envoi refusé : adresse d’un domaine réservé aux tests vers un relais SMTP réel.');
    return false;
  }

  async sendText(email: string, subject: string, text: string, html?: string) {
    this.assertConfigured();
    if (!this.deliverable(email)) throw new ServiceUnavailableException();
    try {
      await this.transport!.sendMail({
        from: this.config.mailFrom,
        to: email,
        subject,
        text,
        html,
      });
    } catch {
      // Ni l'adresse ni le contenu ne sont journalisés.
      this.logger.warn('L’envoi par SMTP a échoué.');
      throw new ServiceUnavailableException();
    }
  }

  /** Logo des courriels, servi par l'origine publique configurée. */
  get logoUrl() {
    return mailLogoUrl(this.config.frontOrigin);
  }

  contactMessageId(operationId: string) {
    return `<contact.${operationId}@${new URL(this.config.frontOrigin).hostname}>`;
  }

  async sendContactReply(email: string, subject: string, text: string, messageId: string, html?: string): Promise<ContactDelivery> {
    this.assertConfigured();
    if (!this.deliverable(email)) return 'FAILED';
    try {
      const info = await this.transport!.sendMail({
        from: this.config.mailFrom,
        to: { address: email, name: '' },
        subject,
        text,
        html,
        messageId,
      });
      return info.accepted.length === 1 ? 'SENT' : info.rejected.length ? 'FAILED' : 'UNCERTAIN';
    } catch (error) {
      this.logger.warn('Le relais SMTP n’a pas confirmé une réponse de contact.');
      const { code, command, responseCode, timeoutType, originalCode } = (error ?? {}) as {
        code?: string; command?: string; responseCode?: number; timeoutType?: string; originalCode?: string;
      };
      // Une rupture ou un délai sans réponse finale peut survenir après l’acceptation du DATA.
      const rejected = typeof responseCode === 'number' && responseCode >= 400 && responseCode < 600
        && /^(?:AUTH\b.*|EHLO|HELO|STARTTLS|MAIL FROM|RCPT TO|DATA)$/.test(command ?? '');
      const beforeData = code === 'EDNS' || code === 'EAUTH' || code === 'EENVELOPE'
        || (command === 'CONN' && originalCode === 'ECONNREFUSED')
        || timeoutType === 'CONNECT_TIMEOUT' || timeoutType === 'GREETING_TIMEOUT' || timeoutType === 'UPGRADE_TIMEOUT';
      return rejected || beforeData ? 'FAILED' : 'UNCERTAIN';
    }
  }
}

@Module({ providers: [MailService], exports: [MailService] })
export class MailModule {}
