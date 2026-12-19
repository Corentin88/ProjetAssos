import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { contentLog } from '../content/content.shared.js';
import { pageWindow, type PageQuery } from '../pagination.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { loadAnnouncement } from './newsletter-announcement.js';
import { announcementMail, broadcastNamePrefix, digestMail, sortDigestArticles } from './newsletter-mail.js';
import { campaignLeaseMinutes, latestDigestSlot, lockNewsletterSettings, processDueDigest } from './newsletter-schedule.js';
import { mailLogoUrl } from '../mail/mail-layout.js';
import { NewsletterConfig } from './newsletter.config.js';
import type { AdminAuthorization } from './newsletter-subscriptions.service.js';
import {
  NEWSLETTER_PROVIDER,
  NewsletterProviderError,
  type NewsletterProvider,
} from './newsletter-provider.js';

/** Passage du worker : synchronisation des contacts puis campagnes, sans file externe. */
const tickMs = 15_000;
const syncBatch = 10;
const campaignBatch = 3;
const maxSyncAttempts = 10;
const maxCampaignAttempts = 6;
const leaseMinutes = campaignLeaseMinutes;
/** Report d'une campagne suspendue par une désinscription non synchronisée. */
const blockedDelayMs = 60_000;

const backoffMs = (attempts: number, retryAfterSeconds?: number) =>
  Math.max((retryAfterSeconds ?? 0) * 1000, Math.min(60_000 * 2 ** Math.max(attempts - 1, 0), 6 * 3_600_000));

const failureSummary = (error: unknown) =>
  error instanceof NewsletterProviderError ? error.summary : 'Erreur interne lors du traitement.';

/**
 * File persistante PostgreSQL (aucun Redis ni courtier) :
 * - abonnements : l'état souhaité (ACTIVE ou UNSUBSCRIBED) est poussé vers Resend ; la mise à jour
 *   finale compare la version lue, donc un changement survenu pendant l'appel sera repris ;
 * - campagnes : verrou SKIP LOCKED + bail, Broadcast créé en brouillon puis envoyé. En cas de doute,
 *   l'état du Broadcast est relu chez Resend : jamais de seconde création ni de second envoi à l'aveugle.
 *   Avant toute création, un Broadcast déjà créé pour l'article est recherché chez Resend (préfixe du nom) :
 *   cela couvre un arrêt brutal entre la création et l'enregistrement, et la restauration d'une sauvegarde.
 * - aucune campagne n'est créée ni envoyée tant qu'une désinscription n'a pas été retirée du segment.
 * - mode hebdomadaire : les annonces d'articles attendent l'échéance (samedi 10 h par défaut) ; elles sont
 *   alors regroupées dans une campagne DIGEST unique, traitée ensuite comme une annonce (même file,
 *   même verrou, même réconciliation par préfixe de nom, ici l'identifiant du récapitulatif).
 */
@Injectable()
export class NewsletterWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NewsletterWorker.name);
  private timer?: ReturnType<typeof setInterval>;
  private running?: Promise<void>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: NewsletterConfig,
    @Inject(NEWSLETTER_PROVIDER) private readonly provider: NewsletterProvider,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.tick().catch(() => this.logger.warn('Le traitement de la newsletter sera retenté.')), tickMs);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.running?.catch(() => undefined);
  }

  /** Un seul passage à la fois ; un appel pendant un passage attend sa fin puis en relance un. */
  async tick() {
    await this.running?.catch(() => undefined);
    this.running = (async () => {
      // Désabonnements poussés d'abord : un désabonné du site sort du segment avant tout envoi.
      await this.syncSubscriptions();
      const weekly = await this.planDigest();
      await this.processCampaigns(weekly && this.config.active);
    })().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  async syncSubscriptions() {
    if (!this.config.active) return;
    const rows = await this.prisma.newsletterSubscription.findMany({
      where: { syncStatus: 'PENDING', syncNextAt: { lte: new Date() } },
      orderBy: { syncNextAt: 'asc' },
      take: syncBatch,
      select: { id: true, email: true, status: true, syncVersion: true, syncAttempts: true },
    });
    for (const row of rows) {
      const settled = { id: row.id, syncVersion: row.syncVersion };
      try {
        if (row.status === 'ACTIVE') await this.provider.subscribe(row.email);
        else if (row.status === 'UNSUBSCRIBED') await this.provider.unsubscribe(row.email);
        await this.prisma.newsletterSubscription.updateMany({
          where: settled,
          data: { syncStatus: 'SYNCED', syncAttempts: 0, syncError: null },
        });
      } catch (error) {
        const attempts = row.syncAttempts + 1;
        const final = (error instanceof NewsletterProviderError && error.failure === 'REJECTED') || attempts >= maxSyncAttempts;
        await this.prisma.newsletterSubscription.updateMany({
          where: settled,
          data: {
            syncStatus: final ? 'FAILED' : 'PENDING',
            syncAttempts: attempts,
            syncNextAt: new Date(Date.now() + backoffMs(attempts, (error as NewsletterProviderError).retryAfterSeconds)),
            syncError: failureSummary(error).slice(0, 200),
          },
        });
        // Erreur de compte (clé, quota) : inutile d'insister sur les lignes suivantes de ce passage.
        if (!(error instanceof NewsletterProviderError) || error.failure !== 'REJECTED') break;
      }
    }
  }

  /**
   * Crée le récapitulatif de l'échéance atteinte, s'il y a lieu. La ligne des réglages est verrouillée :
   * deux instances ou un administrateur qui enregistre en même temps ne créent jamais deux récapitulatifs
   * pour la même échéance. Le recalcul n'a lieu que si une échéance est due (une seule lecture sinon).
   * Renvoie vrai en mode hebdomadaire.
   */
  async planDigest(now = new Date()) {
    const settings = await this.prisma.newsletterSettings.findUnique({ where: { id: 1 } });
    if (settings && settings.mode !== 'WEEKLY') return false;
    // Newsletter inactive : aucune annonce n'est regroupée ; elles seront écartées sans envoi rétroactif.
    if (!this.config.active) return true;
    // Échéance déjà traitée : aucune transaction, une seule lecture par passage.
    if (settings && latestDigestSlot(now, settings) <= settings.lastDigestAt) return true;
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockNewsletterSettings(tx);
      await processDueDigest(tx, locked, now, this.config.maxAgeMs);
    });
    return true;
  }

  /**
   * `waitForDigest` : en mode hebdomadaire, une annonce d'article jamais engagée auprès de Resend reste
   * en attente du récapitulatif. Une annonce déjà engagée (Broadcast créé avant le changement de mode)
   * poursuit son traitement individuel : jamais d'abandon d'un envoi en cours, jamais de doublon.
   */
  async processCampaigns(waitForDigest = false) {
    const claimed = await this.prisma.$queryRaw<{ id: string }[]>`
      UPDATE newsletter_campaigns SET locked_at = statement_timestamp()
      WHERE id IN (
        SELECT id FROM newsletter_campaigns
        WHERE status IN ('PENDING', 'SENDING', 'UNCERTAIN') AND attempts < ${maxCampaignAttempts}
          AND next_attempt_at <= statement_timestamp()
          AND NOT (${waitForDigest} AND kind = 'ARTICLE' AND status = 'PENDING' AND broadcast_id IS NULL)
          AND (locked_at IS NULL OR locked_at < statement_timestamp() - make_interval(mins => ${leaseMinutes}))
        ORDER BY created_at LIMIT ${campaignBatch}
        FOR UPDATE SKIP LOCKED
      ) RETURNING id`;
    for (const { id } of claimed) {
      try {
        await this.processCampaign(id);
      } catch {
        this.logger.warn({ message: 'Une campagne de newsletter n’a pas pu être traitée.', campaignId: id });
      } finally {
        await this.prisma.newsletterCampaign.updateMany({ where: { id }, data: { lockedAt: null } });
      }
    }
  }

  private async processCampaign(id: string) {
    const campaign = await this.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id } });
    const update = (data: Prisma.NewsletterCampaignUpdateInput) => this.prisma.newsletterCampaign.update({ where: { id }, data });
    const expired = Date.now() - campaign.createdAt.getTime() > this.config.maxAgeMs;
    const attempts = campaign.attempts + 1;
    const later = (error: unknown) => new Date(Date.now() + backoffMs(attempts, (error as NewsletterProviderError)?.retryAfterSeconds));

    if (!this.config.active) {
      // Sans configuration valide, la campagne n'est pas conservée pour un envoi rétroactif.
      if (!campaign.broadcastId)
        return update({ status: 'SKIPPED', lastError: this.config.state === 'DISABLED' ? 'Newsletter désactivée.' : 'Configuration Resend incomplète.' });
      return update({ nextAttemptAt: new Date(Date.now() + 3_600_000), lastError: 'Configuration Resend incomplète : vérification reportée.' });
    }

    // Garde-fou : une personne désinscrite sur le site mais encore présente dans le segment Resend
    // (synchronisation en attente ou en échec) ne doit rien recevoir. Aucune tentative n'est consommée.
    const blocked = !expired && (await this.unsyncedUnsubscriptions()) > 0;
    if (blocked)
      return update({
        nextAttemptAt: new Date(Date.now() + blockedDelayMs),
        lastError: 'Envoi suspendu : désinscriptions pas encore retirées du segment Resend.',
      });

    // Identifiant du nom interne du Broadcast : l'article pour une annonce, la campagne pour un récapitulatif.
    const anchorId = campaign.kind === 'DIGEST' ? campaign.id : campaign.articleId;
    let broadcastId = campaign.broadcastId;
    if (!broadcastId && !expired && anchorId) {
      // Réconciliation : un Broadcast existe peut-être déjà pour cette campagne (création non enregistrée).
      try {
        const existing = await this.provider.findBroadcast(broadcastNamePrefix(anchorId));
        if (existing) {
          broadcastId = existing.id;
          await update({ status: 'SENDING', broadcastId, lastError: null });
        }
      } catch (error) {
        return update({
          ...(attempts >= maxCampaignAttempts && { status: 'UNCERTAIN' }),
          attempts,
          nextAttemptAt: later(error),
          lastError: failureSummary(error),
        });
      }
    }
    if (broadcastId) {
      // Broadcast déjà créé : relire son état avant toute action (aucune garantie d'idempotence côté Resend).
      let status;
      try {
        status = await this.provider.broadcastStatus(broadcastId);
      } catch (error) {
        return update({
          ...(attempts >= maxCampaignAttempts && { status: 'UNCERTAIN' }),
          attempts,
          nextAttemptAt: later(error),
          lastError: failureSummary(error),
        });
      }
      if (status === 'queued' || status === 'scheduled' || status === 'sent')
        return update({ status: 'SENT', sentAt: campaign.sentAt ?? new Date(), lastError: null });
      if (status === 'canceled') return update({ status: 'FAILED', lastError: 'Broadcast annulé dans Resend.' });
      if (status !== 'draft') return update({ status: 'UNCERTAIN', attempts, nextAttemptAt: later(undefined), lastError: 'État du Broadcast inconnu.' });
      if (expired) return update({ status: 'SKIPPED', lastError: 'Délai d’envoi dépassé : brouillon non envoyé.' });
    } else {
      if (expired) return update({ status: 'SKIPPED', lastError: 'Délai d’envoi dépassé.' });
      let content;
      if (campaign.kind === 'DIGEST') {
        content = await this.loadDigest(campaign);
        if (!content) return update({ status: 'SKIPPED', lastError: 'Articles retirés de la publication avant l’envoi.' });
      } else {
        const article = campaign.articleId ? await loadAnnouncement(this.prisma, this.origins(), campaign.articleId) : undefined;
        if (!article) return update({ status: 'SKIPPED', lastError: 'Article retiré de la publication avant l’envoi.' });
        content = announcementMail(article);
      }
      try {
        broadcastId = await this.provider.createBroadcast(content);
      } catch (error) {
        // Une création en échec ou incertaine laisse au pire un brouillon orphelin : un brouillon n'envoie rien.
        const final = (error instanceof NewsletterProviderError && error.failure === 'REJECTED') || attempts >= maxCampaignAttempts;
        return update({ status: final ? 'FAILED' : 'PENDING', attempts, nextAttemptAt: later(error), lastError: failureSummary(error) });
      }
      await update({ status: 'SENDING', broadcastId, attempts, lastError: null });
    }

    try {
      await this.provider.sendBroadcast(broadcastId);
      await update({ status: 'SENT', sentAt: new Date(), lastError: null });
    } catch (error) {
      const failure = error instanceof NewsletterProviderError ? error.failure : 'UNKNOWN';
      if (failure === 'REJECTED') return update({ status: 'FAILED', lastError: failureSummary(error) });
      // RETRY : non traité, le prochain passage relira l'état puis renverra. UNKNOWN : à vérifier.
      return update({
        status: failure === 'RETRY' && attempts < maxCampaignAttempts ? 'SENDING' : 'UNCERTAIN',
        attempts,
        nextAttemptAt: later(error),
        lastError: failureSummary(error),
      });
    }
  }

  private origins() {
    return { front: this.config.publicOrigin, api: this.config.apiOrigin };
  }

  /**
   * Contenu du récapitulatif relu au moment de l'envoi : un article dépublié ou supprimé depuis son
   * regroupement est écarté ; sans article restant, aucun courriel n'est envoyé.
   */
  private async loadDigest(campaign: { id: string; periodStart: Date | null; periodEnd: Date | null }) {
    const children = await this.prisma.newsletterCampaign.findMany({
      where: { digestId: campaign.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { articleId: true },
    });
    const origins = this.origins();
    const articles = [];
    for (const { articleId } of children) {
      const article = articleId ? await loadAnnouncement(this.prisma, origins, articleId) : undefined;
      if (article) articles.push(article);
    }
    if (!articles.length || !campaign.periodStart || !campaign.periodEnd) return undefined;
    return digestMail({
      digestId: campaign.id,
      periodStart: campaign.periodStart,
      periodEnd: campaign.periodEnd,
      articles: sortDigestArticles(articles),
      logoUrl: mailLogoUrl(origins.front),
    });
  }

  /** Désinscriptions dont le retrait du segment Resend n'est pas encore confirmé. */
  private unsyncedUnsubscriptions() {
    return this.prisma.newsletterSubscription.count({ where: { status: 'UNSUBSCRIBED', syncStatus: { not: 'SYNCED' } } });
  }

  /** Campagnes envoyées ou à envoyer : les annonces regroupées n'apparaissent qu'au travers de leur récapitulatif. */
  async campaigns(query: PageQuery) {
    const where = { status: { not: 'GROUPED' as const } };
    const total = await this.prisma.newsletterCampaign.count({ where });
    const { meta, skip, take } = pageWindow(total, query);
    const items = await this.prisma.newsletterCampaign.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip,
      take,
      select: {
        id: true, kind: true, articleId: true, articleTitle: true, status: true, attempts: true, lastError: true,
        createdAt: true, sentAt: true, broadcastId: true, periodStart: true, periodEnd: true,
        _count: { select: { articles: true } },
      },
    });
    const maxAge = this.config.maxAgeMs;
    return {
      ...meta,
      totals: { tous: total },
      campaigns: items.map(({ broadcastId, _count, ...item }) => ({
        ...item,
        articleCount: item.kind === 'DIGEST' ? _count.articles : 1,
        broadcastCreated: Boolean(broadcastId),
        retryable: this.retryable(item, maxAge),
      })),
    };
  }

  /** Une annonce sans article (supprimé) n'est plus relançable ; un récapitulatif l'est tant qu'il est récent. */
  private retryable(campaign: { status: string; kind: string; createdAt: Date; articleId: string | null }, maxAge: number) {
    return (campaign.status === 'FAILED' || campaign.status === 'UNCERTAIN')
      && (campaign.kind === 'DIGEST' || Boolean(campaign.articleId))
      && Date.now() - campaign.createdAt.getTime() <= maxAge;
  }

  /**
   * Relance administrateur, seulement si elle est sûre : campagne échouée ou incertaine, article encore
   * présent, délai d'envoi non dépassé. Si un Broadcast existe, son état est relu avant tout envoi.
   */
  async retry(actorId: string, id: string, authorize: AdminAuthorization) {
    await this.prisma.$transaction(async (tx) => {
      await authorize(tx);
      const [campaign] = await tx.$queryRaw<{ status: string; kind: string; createdAt: Date; articleId: string | null; lockedAt: Date | null }[]>`
        SELECT status, kind::text AS kind, created_at AS "createdAt", article_id AS "articleId", locked_at AS "lockedAt"
        FROM newsletter_campaigns WHERE id = ${id}::uuid FOR UPDATE`;
      if (!campaign) throw new NotFoundException();
      if (campaign.lockedAt || !this.retryable(campaign, this.config.maxAgeMs))
        throw new ConflictException();
      await tx.newsletterCampaign.update({
        where: { id },
        data: { status: campaign.status === 'FAILED' ? 'PENDING' : 'UNCERTAIN', attempts: 0, nextAttemptAt: new Date(), lastError: null },
      });
      await contentLog(tx, actorId, 'NEWSLETTER', id, 'UPDATE', 'Campagne de newsletter relancée.');
    });
  }
}
