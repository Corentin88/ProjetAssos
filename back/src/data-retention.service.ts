import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from './prisma/prisma.module.js';
import { trafficDay, trafficPeriodStart, trafficRetentionDays } from './admin/traffic.js';

/**
 * Purge horaire des données dont la durée de conservation est écoulée (règles du cahier des charges et RGPD) :
 * - jetons de compte et sessions expirés : inutiles une fois expirés, ils ne sont plus jamais acceptés ;
 * - notifications : 1 an au maximum ;
 * - données de modération d'un commentaire supprimé par un administrateur (contenu, auteur, motif,
 *   historique des modifications) : 6 mois, puis suppression automatique ;
 * - compteurs de fréquentation : `trafficRetentionDays` jours (agrégats anonymes, voir admin/traffic.ts) ;
 * - newsletter : demandes jamais confirmées dès l'expiration du lien, désabonnements synchronisés après
 *   30 jours, identifiants de webhooks après 7 jours (voir purgeNewsletter) ;
 * - messages de contact : 12 mois après le dernier échange (voir purgeContactMessages).
 *
 * Les purges sont idempotentes : une exécution manquée (redémarrage) est rattrapée à la suivante.
 * Les familles sont indépendantes : l'échec de l'une n'empêche pas l'autre et n'est que journalisé.
 */
@Injectable()
export class DataRetentionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DataRetentionService.name);
  private timer?: NodeJS.Timeout;
  private pending?: Promise<void>;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    // Une seule purge à la fois : un passage encore en cours fait sauter le suivant. `unref` évite que
    // ce minuteur retienne le processus à l'arrêt ; onModuleDestroy attend la purge en cours.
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
      purgeNewsletter(this.prisma, now),
      purgeContactMessages(this.prisma, now),
    ]);
    if (operations[0].status === 'rejected')
      this.logger.warn('La purge des données d’authentification et de communauté a échoué.');
    if (operations[1].status === 'rejected')
      this.logger.warn('La purge des compteurs de fréquentation a échoué.');
    if (operations[2].status === 'rejected')
      this.logger.warn('La purge des données de la newsletter a échoué.');
    if (operations[3].status === 'rejected')
      this.logger.warn('La purge des messages de contact a échoué.');
    else if (operations[3].value > 0)
      // Réexamen : sans décision dans l'administration, ces messages seraient conservés indéfiniment.
      this.logger.warn(`${operations[3].value} message(s) de contact échu(s) conservé(s) : réponse en cours ou incertaine à trancher dans l'administration (Messages).`);
  }

  private async purgeAccountsAndCommunity(now: Date) {
    await this.prisma.$transaction(async tx => {
      await tx.accountToken.deleteMany({
        where: { expiresAt: { lte: now } },
      });
      await tx.session.deleteMany({ where: { expiresAt: { lte: now } } });
      await tx.$executeRaw`DELETE FROM notifications WHERE created_at <= now() - INTERVAL '1 year'`;
      // Purge du dossier de modération. Ordre : historique des modifications, puis détachement de l'auteur
      // (le commentaire reste le placeholder public « Commentaire supprimé », réponses conservées, sans
      // donnée personnelle), puis suppression de la modération qui sert de date de référence.
      await tx.$executeRaw`DELETE FROM comment_edits e USING comment_moderations m
        WHERE e.comment_id = m.comment_id AND m.created_at <= now() - INTERVAL '6 months'`;
      await tx.$executeRaw`UPDATE comments c SET user_id = NULL FROM comment_moderations m
        WHERE c.id = m.comment_id AND m.created_at <= now() - INTERVAL '6 months'`;
      await tx.$executeRaw`DELETE FROM comment_moderations WHERE created_at <= now() - INTERVAL '6 months'`;
    });
  }
}

/**
 * Minimisation des données de la newsletter :
 * - lien de confirmation expiré : jeton effacé ; une adresse jamais confirmée est alors supprimée ;
 * - désabonnement depuis plus de 30 jours et déjà répercuté chez Resend : ligne supprimée ;
 * - identifiants de webhooks : 7 jours, bien au-delà de la fenêtre de rejeu de 5 minutes.
 * Les campagnes (titre d'article et statut, sans donnée personnelle) restent dans l'historique.
 */
export async function purgeNewsletter(prisma: PrismaService, now: Date) {
  await prisma.$transaction(async tx => {
    await tx.newsletterSubscription.updateMany({
      where: { confirmExpiresAt: { lte: now } },
      data: { confirmTokenHash: null, confirmExpiresAt: null, requestUserId: null },
    });
    await tx.newsletterSubscription.deleteMany({ where: { status: 'PENDING', confirmTokenHash: null } });
    await tx.newsletterSubscription.deleteMany({
      where: {
        status: 'UNSUBSCRIBED',
        syncStatus: 'SYNCED',
        confirmTokenHash: null,
        unsubscribedAt: { lte: new Date(now.getTime() - 30 * 86_400_000) },
      },
    });
    await tx.newsletterWebhookEvent.deleteMany({ where: { receivedAt: { lte: new Date(now.getTime() - 7 * 86_400_000) } } });
  });
}

/** Conservation d'un message de contact après le dernier échange (choix de l'association, non imposé par un texte). */
export const contactMessageRetention = '12 months';

/**
 * Messages de contact : suppression 12 mois après le dernier échange, c'est-à-dire la dernière réponse
 * acceptée par le relais (`replied_at`, mise à jour à chaque réponse), sinon la réception. Un message sans
 * réponse n'est donc jamais conservé indéfiniment. Les réponses suivent par cascade ; le journal d'activité
 * ne garde que l'identifiant du message.
 *
 * Exception : un message dont une réponse est en cours d'envoi ou incertaine (PENDING, UNCERTAIN) est
 * conservé, car l'issue de l'envoi doit d'abord être tranchée dans l'administration. Renvoie le nombre de
 * ces messages échus mais conservés, signalé à chaque passage pour qu'ils soient réexaminés.
 *
 * Concurrence : les messages échus sont d'abord verrouillés (même verrou de ligne que lockMessage, pris par
 * une réponse avant de réserver son envoi). La suppression, instruction suivante, relit les réponses avec un
 * nouvel instantané : une réponse réservée entre-temps est vue et protège son message. Une réponse demandée
 * après la suppression ne trouve plus le message (404) et n'envoie rien.
 */
export async function purgeContactMessages(prisma: PrismaService, now: Date) {
  return prisma.$transaction(async tx => {
    const expired = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM contact_messages
      WHERE COALESCE(replied_at, created_at) <= ${now}::timestamptz - ${contactMessageRetention}::interval
      ORDER BY id FOR UPDATE`;
    if (!expired.length) return 0;
    const ids = expired.map(row => row.id);
    await tx.$executeRaw`
      DELETE FROM contact_messages m
      WHERE m.id = ANY(${ids}::uuid[])
        AND COALESCE(m.replied_at, m.created_at) <= ${now}::timestamptz - ${contactMessageRetention}::interval
        AND NOT EXISTS (SELECT 1 FROM contact_replies r
                        WHERE r.contact_message_id = m.id AND r.status IN ('PENDING', 'UNCERTAIN'))`;
    const [{ kept }] = await tx.$queryRaw<{ kept: number }[]>`
      SELECT count(*)::int AS kept FROM contact_messages m
      WHERE m.id = ANY(${ids}::uuid[])
        AND EXISTS (SELECT 1 FROM contact_replies r
                    WHERE r.contact_message_id = m.id AND r.status IN ('PENDING', 'UNCERTAIN'))`;
    return kept;
  });
}
