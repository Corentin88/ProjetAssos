import { Injectable } from '@nestjs/common';
import { IsIn, IsInt, Matches, Max, Min } from 'class-validator';
import type { NewsletterSendMode } from '../../generated/prisma/client.js';
import { lockAdmin } from '../auth/admin-lock.js';
import { SessionService, type Principal } from '../auth/session.service.js';
import { contentLog } from '../content/content.shared.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { NewsletterConfig } from './newsletter.config.js';
import {
  collectDigest,
  digestTimeZone,
  formatSendTime,
  latestDigestSlot,
  lockNewsletterSettings,
  parseSendTime,
  processDueDigest,
  upcomingDigest,
  type LockedSettings,
} from './newsletter-schedule.js';

const weekdays = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];

export class NewsletterSettingsDto {
  @IsIn(['INDIVIDUAL', 'WEEKLY'])
  mode!: NewsletterSendMode;

  /** Jour ISO 8601 : 1 = lundi … 7 = dimanche. */
  @IsInt()
  @Min(1)
  @Max(7)
  weekday!: number;

  /** Heure locale de Paris, « HH:MM » sur 24 heures. */
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  time!: string;
}

/**
 * Paramètres d'envoi de la newsletter (ligne unique `newsletter_settings`).
 *
 * Un changement ne provoque jamais d'envoi rétroactif ni de doublon :
 * - l'échéance déjà atteinte sous les anciens paramètres est d'abord traitée (même règle que le worker) ;
 * - passage au mode individuel : les annonces en attente du récapitulatif partent aussitôt, réunies dans
 *   un récapitulatif de transition unique (et non en série d'annonces, dont les plus anciennes seraient
 *   d'ailleurs écartées par le délai d'envoi) ;
 * - passage au mode hebdomadaire, ou nouveau jour, ou nouvelle heure : les annonces en attente rejoignent
 *   le prochain récapitulatif ; l'échéance repart de l'instant présent (aucune échéance passée rattrapée).
 * Les annonces déjà engagées auprès de Resend (Broadcast créé) poursuivent toujours leur traitement.
 */
@Injectable()
export class NewsletterSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly config: NewsletterConfig,
  ) {}

  async get(now = new Date()) {
    const settings = await this.prisma.$transaction((tx) => lockNewsletterSettings(tx));
    return this.view(settings, now);
  }

  async update(actor: Principal, input: NewsletterSettingsDto, now = new Date()) {
    const sendMinute = parseSendTime(input.time);
    const settings = await this.prisma.$transaction(async (tx) => {
      await lockAdmin(tx, this.sessions, actor);
      const current = await lockNewsletterSettings(tx);
      const active = this.config.active;
      if (active) await processDueDigest(tx, current, now, this.config.maxAgeMs);
      if (active && current.mode === 'WEEKLY' && input.mode === 'INDIVIDUAL') {
        const slot = latestDigestSlot(now, current);
        const periodStart = slot > current.lastDigestAt ? slot : current.lastDigestAt;
        await collectDigest(tx, now, periodStart, 'Récapitulatif (passage à l’envoi immédiat)');
      }
      const changed = current.mode !== input.mode
        || (input.mode === 'WEEKLY' && (current.weekday !== input.weekday || current.sendMinute !== sendMinute));
      const saved = await tx.newsletterSettings.update({
        where: { id: 1 },
        data: { mode: input.mode, weekday: input.weekday, sendMinute, ...(changed && { lastDigestAt: now }) },
        select: { mode: true, weekday: true, sendMinute: true, lastDigestAt: true },
      });
      const description = input.mode === 'WEEKLY'
        ? `Newsletter : récapitulatif hebdomadaire le ${weekdays[input.weekday - 1]} à ${input.time} (heure de Paris).`
        : 'Newsletter : envoi immédiat à chaque publication.';
      await contentLog(tx, actor.userId, 'NEWSLETTER', null, 'UPDATE', description);
      return saved;
    });
    return this.view(settings, now);
  }

  /** Vue administrateur : réglages, prochain récapitulatif et annonces pas encore engagées auprès de Resend. */
  private async view(settings: LockedSettings, now: Date) {
    const pendingArticles = await this.prisma.newsletterCampaign.count({
      where: { kind: 'ARTICLE', status: 'PENDING', broadcastId: null },
    });
    const next = upcomingDigest(settings, now, this.config.maxAgeMs);
    return {
      mode: settings.mode,
      weekday: settings.weekday,
      time: formatSendTime(settings.sendMinute),
      timeZone: digestTimeZone,
      nextDigestAt: next?.toISOString() ?? null,
      lastDigestAt: settings.lastDigestAt.toISOString(),
      pendingArticles,
    };
  }
}
