import { ConflictException, Injectable, Logger, Module, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { NewsletterStatus, Prisma } from '../../generated/prisma/client.js';
import { RuntimeConfig } from '../config/runtime.module.js';
import { contentLog } from '../content/content.shared.js';
import { mailLogoPath } from '../mail/mail-layout.js';
import { MailModule, MailService } from '../mail/mail.service.js';
import { containsText, pageWindow, type PageQuery } from '../pagination.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { confirmSubscription, prepareConfirmation, subscribeVerifiedSignup, unsubscription } from './newsletter-accounts.js';
import { confirmationMail } from './newsletter-mail.js';
import { NewsletterConfig } from './newsletter.config.js';

export type AccountNewsletterStatus = 'NONE' | 'PENDING' | 'ACTIVE' | 'UNSUBSCRIBED';

/**
 * Événement de contact Resend déjà authentifié (signature Svix vérifiée). `unsubscribed` vaut true pour
 * un désabonnement global (contact.updated) ou un retrait du Topic CAPSC (contact.topics.updated).
 */
export type ContactEvent = { type: string; createdAt: Date; email: string; unsubscribed: boolean };

const unsubscribingEvents = new Set(['contact.updated', 'contact.topics.updated']);

/**
 * Autorisation d'une écriture d'administration, exécutée en tête de transaction (lockAdmin fourni par le
 * contrôleur : ce module socle ne dépend pas de l'authentification, voir NewsletterCoreModule).
 */
export type AdminAuthorization = (tx: Prisma.TransactionClient) => Promise<void>;

/**
 * Règles métier des abonnements : double opt-in, rattachement à un compte après preuve de
 * contrôle, désabonnements. Aucun appel à Resend ici : le worker synchronise l'état souhaité
 * après COMMIT (jamais d'appel réseau dans une transaction).
 */
@Injectable()
export class NewsletterSubscriptionsService {
  private readonly logger = new Logger(NewsletterSubscriptionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly runtime: RuntimeConfig,
    private readonly config: NewsletterConfig,
  ) {}

  /**
   * Nouvelles inscriptions proposées seulement si la newsletter est volontairement activée et
   * configurée (ou simulée hors production). Une panne de Resend ne ferme pas les inscriptions.
   */
  get available() {
    return this.config.active;
  }

  /**
   * Demande d'abonnement (formulaire public, inscription, Mon compte). L'e-mail de confirmation part
   * après le COMMIT ; la réponse ne dépend jamais de l'existence d'un abonnement.
   */
  async request(email: string, requestUserId: string | null = null) {
    if (!this.available) throw new ServiceUnavailableException();
    this.mail.assertConfigured();
    const token = await this.prisma.$transaction((tx) => prepareConfirmation(tx, email, requestUserId));
    if (!token) return;
    const link = `${this.runtime.frontOrigin}/#/newsletter/confirmer?token=${encodeURIComponent(token)}`;
    const { subject, text, html } = confirmationMail(link, `${this.runtime.frontOrigin}${mailLogoPath}`);
    await this.mail.sendText(email, subject, text, html);
  }

  /** Inscription d'un compte local avec la case cochée : jamais bloquante pour la création du compte. */
  async requestAfterSignup(email: string, userId: string) {
    if (!this.available) return;
    try {
      await this.request(email, userId);
    } catch {
      this.logger.warn('La confirmation d’abonnement à la newsletter n’a pas pu être envoyée après une inscription.');
    }
  }

  /**
   * Création d'un compte Google avec la case cochée, après le COMMIT du compte : un échec ne bloque
   * jamais la création. Ignoré si les inscriptions sont fermées.
   */
  async subscribeAfterVerifiedSignup(userId: string, email: string) {
    if (!this.available) return;
    await this.prisma
      .$transaction((tx) => subscribeVerifiedSignup(tx, userId, email))
      .catch(() => this.logger.warn('L’abonnement à la newsletter demandé à la création d’un compte Google a échoué.'));
  }

  confirm(token: string) {
    return this.prisma.$transaction((tx) => confirmSubscription(tx, token));
  }

  async accountStatus(userId: string) {
    const [user, linked, pending] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } }),
      this.prisma.newsletterSubscription.findUnique({ where: { userId }, select: { status: true } }),
      this.prisma.newsletterSubscription.findFirst({
        where: { requestUserId: userId, confirmExpiresAt: { gt: new Date() } },
        select: { id: true },
      }),
    ]);
    let status: AccountNewsletterStatus = linked?.status === 'ACTIVE' ? 'ACTIVE' : linked ? 'UNSUBSCRIBED' : 'NONE';
    if (status !== 'ACTIVE' && pending) status = 'PENDING';
    return { status, email: user.email, available: this.available };
  }

  async subscribeAccount(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
    await this.request(user.email, userId);
    return this.accountStatus(userId);
  }

  async unsubscribeAccount(userId: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.newsletterSubscription.updateMany({
        where: { requestUserId: userId },
        data: { requestUserId: null, confirmTokenHash: null, confirmExpiresAt: null },
      });
      await tx.newsletterSubscription.updateMany({
        where: { userId, status: { not: 'UNSUBSCRIBED' } },
        data: unsubscription(),
      });
    });
    return this.accountStatus(userId);
  }

  /**
   * Webhook Resend : un événement ne peut que désabonner (le désabonnement est prioritaire et un
   * réabonnement exige un nouveau double opt-in). Un événement antérieur à la dernière confirmation
   * volontaire est ignoré : un webhook en retard n'annule jamais un réabonnement plus récent.
   * Les contacts inconnus (autres projets du même compte Resend) sont ignorés.
   */
  async applyContactEvent(tx: Prisma.TransactionClient, event: ContactEvent) {
    const gone = event.type === 'contact.deleted' || (unsubscribingEvents.has(event.type) && event.unsubscribed);
    if (!gone) return;
    const row = await tx.newsletterSubscription.findUnique({ where: { email: event.email }, select: { id: true, status: true, confirmedAt: true } });
    if (!row || row.status !== 'ACTIVE' || (row.confirmedAt && row.confirmedAt >= event.createdAt)) return;
    await tx.newsletterSubscription.update({ where: { id: row.id }, data: unsubscription() });
  }

  async stats() {
    const now = new Date();
    const [active, pending, unsubscribed, syncFailed, unsubscribeSyncFailed] = await Promise.all([
      this.prisma.newsletterSubscription.count({ where: { status: 'ACTIVE' } }),
      this.prisma.newsletterSubscription.count({ where: { status: { not: 'ACTIVE' }, confirmExpiresAt: { gt: now } } }),
      this.prisma.newsletterSubscription.count({ where: { status: 'UNSUBSCRIBED' } }),
      this.prisma.newsletterSubscription.count({ where: { syncStatus: 'FAILED' } }),
      // Désinscriptions non retirées du segment : elles suspendent les campagnes (voir le worker).
      this.prisma.newsletterSubscription.count({ where: { status: 'UNSUBSCRIBED', syncStatus: 'FAILED' } }),
    ]);
    return { active, pending, unsubscribed, syncFailed, unsubscribeSyncFailed };
  }

  async list(query: PageQuery & { status?: NewsletterStatus; q?: string }) {
    const where: Prisma.NewsletterSubscriptionWhereInput = {
      ...(query.status && { status: query.status }),
      ...(query.q?.trim() && { email: containsText(query.q.trim().toLowerCase()) }),
    };
    const total = await this.prisma.newsletterSubscription.count({ where });
    const { meta, skip, take } = pageWindow(total, query);
    const rows = await this.prisma.newsletterSubscription.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip,
      take,
      select: {
        id: true, email: true, status: true, userId: true, requestedAt: true, confirmedAt: true,
        unsubscribedAt: true, confirmExpiresAt: true, syncStatus: true, syncError: true, createdAt: true,
      },
    });
    const now = new Date();
    const [tous, actifs] = await Promise.all([
      this.prisma.newsletterSubscription.count(),
      this.prisma.newsletterSubscription.count({ where: { status: 'ACTIVE' } }),
    ]);
    return {
      ...meta,
      totals: { tous, actifs },
      subscriptions: rows.map(({ userId, confirmExpiresAt, ...row }) => ({
        ...row,
        hasAccount: Boolean(userId),
        confirmationPending: Boolean(confirmExpiresAt && confirmExpiresAt > now),
      })),
    };
  }

  /** Désabonnement par un administrateur : aucune adresse n'est écrite dans le journal. */
  async adminUnsubscribe(actorId: string, id: string, authorize: AdminAuthorization) {
    await this.prisma.$transaction(async (tx) => {
      await authorize(tx);
      const [row] = await tx.$queryRaw<{ status: NewsletterStatus }[]>`
        SELECT status FROM newsletter_subscriptions WHERE id = ${id}::uuid FOR UPDATE`;
      if (!row) throw new NotFoundException();
      if (row.status === 'UNSUBSCRIBED') return;
      await tx.newsletterSubscription.update({ where: { id }, data: unsubscription() });
      await contentLog(tx, actorId, 'NEWSLETTER', id, 'UPDATE', 'Abonné désinscrit de la newsletter par un administrateur.');
    });
  }

  /**
   * Relance d'une synchronisation en échec (ex. clé corrigée). Une désinscription non synchronisée
   * suspend les campagnes : cette relance est le moyen de les débloquer après correction.
   */
  async adminResync(actorId: string, id: string, authorize: AdminAuthorization) {
    await this.prisma.$transaction(async (tx) => {
      await authorize(tx);
      const [row] = await tx.$queryRaw<{ syncStatus: string }[]>`
        SELECT sync_status AS "syncStatus" FROM newsletter_subscriptions WHERE id = ${id}::uuid FOR UPDATE`;
      if (!row) throw new NotFoundException();
      if (row.syncStatus !== 'FAILED') throw new ConflictException();
      await tx.newsletterSubscription.update({
        where: { id },
        data: { syncStatus: 'PENDING', syncAttempts: 0, syncNextAt: new Date(), syncError: null },
      });
      await contentLog(tx, actorId, 'NEWSLETTER', id, 'UPDATE', 'Synchronisation d’un abonné avec Resend relancée.');
    });
  }
}

/** Module socle sans dépendance à l'authentification : importable par AuthModule sans cycle. */
@Module({
  imports: [MailModule],
  providers: [NewsletterConfig, NewsletterSubscriptionsService],
  exports: [NewsletterConfig, NewsletterSubscriptionsService],
})
export class NewsletterCoreModule {}
