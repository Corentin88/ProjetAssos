import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.module.js';
import { trafficDay, trafficPeriodStart, trafficRetentionDays } from '../admin/traffic.js';

@Injectable()
export class AuthRetentionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AuthRetentionService.name);
  private timer?: NodeJS.Timeout;
  private pending?: Promise<void>;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      if (this.pending) return;
      this.pending = this.purge().finally(() => {
        this.pending = undefined;
      });
    }, 3_600_000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.pending;
  }

  private async purge() {
    const now = new Date();
    const operations = await Promise.allSettled([
      this.purgeAccountsAndCommunity(now),
      this.prisma.trafficDaily.deleteMany({
        where: { day: { lt: trafficPeriodStart(trafficDay(now), trafficRetentionDays) } },
      }),
    ]);
    if (operations[0].status === 'rejected')
      this.logger.warn('La purge des données d’authentification et de communauté a échoué.');
    if (operations[1].status === 'rejected')
      this.logger.warn('La purge des compteurs de fréquentation a échoué.');
  }

  private async purgeAccountsAndCommunity(now: Date) {
    await this.prisma.$transaction(async tx => {
      await tx.accountToken.deleteMany({
        where: { expiresAt: { lte: now } },
      });
      await tx.session.deleteMany({ where: { expiresAt: { lte: now } } });
      await tx.$executeRaw`DELETE FROM notifications WHERE created_at <= now() - INTERVAL '1 year'`;
      // Le placeholder et ses réponses restent en place après la purge du dossier.
      await tx.$executeRaw`DELETE FROM comment_edits e USING comment_moderations m
        WHERE e.comment_id = m.comment_id AND m.created_at <= now() - INTERVAL '6 months'`;
      await tx.$executeRaw`UPDATE comments c SET user_id = NULL FROM comment_moderations m
        WHERE c.id = m.comment_id AND m.created_at <= now() - INTERVAL '6 months'`;
      await tx.$executeRaw`DELETE FROM comment_moderations WHERE created_at <= now() - INTERVAL '6 months'`;
    });
  }
}
