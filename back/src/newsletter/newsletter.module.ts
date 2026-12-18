import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { NewsletterRateGuard } from '../auth/access.guard.js';
import { NewsletterConfig } from './newsletter.config.js';
import { AdminNewsletterController, NewsletterController, NewsletterWebhookController } from './newsletter.controller.js';
import { NEWSLETTER_PROVIDER, ResendNewsletterProvider, SimulatedNewsletterProvider } from './newsletter-provider.js';
import { NewsletterCoreModule } from './newsletter-subscriptions.service.js';
import { NewsletterWorker } from './newsletter.worker.js';

/**
 * Newsletter : abonnements (double opt-in par SMTP), synchronisation Resend et annonces des nouveaux
 * articles par Resend Broadcasts. Sans configuration Resend, le site fonctionne normalement.
 */
@Module({
  imports: [AuthModule, NewsletterCoreModule],
  controllers: [NewsletterController, NewsletterWebhookController, AdminNewsletterController],
  providers: [
    NewsletterWorker,
    NewsletterRateGuard,
    {
      // Simulation sans aucun appel réseau tant que l'envoi réel n'est pas volontairement activé.
      provide: NEWSLETTER_PROVIDER,
      inject: [NewsletterConfig],
      useFactory: (config: NewsletterConfig) =>
        config.state === 'SIMULATED' ? new SimulatedNewsletterProvider() : new ResendNewsletterProvider(config),
    },
  ],
})
export class NewsletterModule {}
