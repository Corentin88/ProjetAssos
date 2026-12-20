import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import pg from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { RuntimeConfig } from '../src/config/runtime.module.js';
import { ArticlesService } from '../src/content/articles.service.js';
import { purgeNewsletter } from '../src/data-retention.service.js';
import { configureHttp } from '../src/http.js';
import { NewsletterRateGuard } from '../src/auth/access.guard.js';
import { MailService } from '../src/mail/mail.service.js';
import { detachOnEmailChange, subscribeVerifiedSignup } from '../src/newsletter/newsletter-accounts.js';
import { NewsletterConfig } from '../src/newsletter/newsletter.config.js';
import { NEWSLETTER_PROVIDER } from '../src/newsletter/newsletter-provider.js';
import { AdminNewsletterController } from '../src/newsletter/newsletter.controller.js';
import { RequestLimit } from '../src/auth/request-limit.js';
import { NewsletterWorker } from '../src/newsletter/newsletter.worker.js';
import { NewsletterSettingsService } from '../src/newsletter/newsletter-settings.service.js';
import { nextDigestSlot, parisInstant } from '../src/newsletter/newsletter-schedule.js';
import { PrismaService } from '../src/prisma/prisma.module.js';
import { AccountsService } from '../src/users/accounts.service.js';
import { FakeNewsletterProvider } from './support/fake-newsletter-provider.js';
import { createTestSession } from './support/sessions.js';
import { testRuntimeConfig } from './support/runtime-config.js';

// Newsletter : double opt-in, rattachement aux comptes, webhooks Resend signés, file de campagnes
// et reprise après incident. Base PostgreSQL locale et jetable ; Resend est remplacé par un
// simulateur déterministe et les e-mails transactionnels sont capturés (aucun envoi réel).
const isolatedUrl = process.env.PROJETASSOS_NEWSLETTER_TEST_DATABASE_URL;
const prefix = '/api/v1';
const frontOrigin = 'http://localhost:5173';
const webhookKey = randomBytes(24);
const webhookSecret = `whsec_${webhookKey.toString('base64')}`;
// Identifiants de recette générés à chaque exécution : aucune valeur sensible figée dans le dépôt.
// 32 caractères base64url, conformes à la politique de mot de passe (12 à 128 caractères).
const password = randomBytes(24).toString('base64url');
const apiKey = `re_${randomBytes(24).toString('base64url')}`;
type Actor = { id: string; token: string; sessionId: string; email: string };
type Mail = { to: string; subject: string; text: string; html?: string };

describe.skipIf(!isolatedUrl)('Newsletter sur PostgreSQL isolé', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let worker: NewsletterWorker;
  let config: NewsletterConfig;
  let admin: Actor;
  let member: Actor;
  const provider = new FakeNewsletterProvider();
  const mails: Mail[] = [];
  let ip = 0;
  const api = () => request(app.getHttpServer());
  // Une adresse IP par requête : le quota de la newsletter est vérifié par un test dédié.
  const from = <T extends request.Test>(call: T) => call.set('X-Forwarded-For', `198.51.100.${(ip++ % 250) + 1}`);
  const as = <T extends request.Test>(call: T, actor: Actor) => from(call).auth(actor.token, { type: 'bearer' });
  const subscribe = (email: string) => from(api().post(`${prefix}/newsletter/subscriptions`)).send({ email });
  const confirm = (token: string) => from(api().post(`${prefix}/newsletter/confirm`)).send({ token });
  const tokenOf = (mail: Mail) => /token=([A-Za-z0-9_-]{43})/.exec(mail.text)![1];
  const lastMailTo = (email: string) => mails.filter(mail => mail.to === email).at(-1)!;
  const row = (email: string) => prisma.newsletterSubscription.findUnique({ where: { email } });
  const mailbox = () => `abonne-${randomUUID()}@example.test`;

  async function actor(role: 'ADMIN' | 'USER', email = mailbox()): Promise<Actor> {
    const user = await prisma.user.create({ data: {
      role, email, googleId: randomUUID(), profile: { create: { firstName: 'Camille', lastName: 'Recette' } },
    } });
    const session = await createTestSession(app, user.id);
    return { id: user.id, token: session.accessToken, sessionId: session.sessionId, email };
  }

  async function draft(title = 'Fête du village') {
    return prisma.article.create({ data: {
      slug: `article-${randomUUID()}`, userId: admin.id,
      versions: { create: { kind: 'WORKING', title, authorNameFormat: 'ASSOCIATION', blocks: { create: [
        { position: 0, type: 'PARAGRAPH', data: { text: 'Rendez-vous samedi <b>place de l’église</b> & {{{RESEND_UNSUBSCRIBE_URL}}}.' } },
      ] } } },
    } });
  }
  const act = (id: string, action: string, body: object = {}) =>
    as(api().post(`${prefix}/admin/content/articles/${id}/actions`), admin).send({ action, confirmed: true, ...body });

  function signed(body: object, options: { id?: string; at?: number; secret?: Buffer } = {}) {
    const raw = JSON.stringify(body);
    const id = options.id ?? `msg_${randomUUID()}`;
    const timestamp = String(options.at ?? Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', options.secret ?? webhookKey).update(`${id}.${timestamp}.${raw}`).digest('base64');
    return api().post(`${prefix}/newsletter/webhooks/resend`)
      .set('Content-Type', 'application/json')
      .set({ 'svix-id': id, 'svix-timestamp': timestamp, 'svix-signature': `v1,${signature}` })
      .send(raw);
  }

  async function activeSubscriber(email = mailbox()) {
    await subscribe(email).expect(202);
    await confirm(tokenOf(lastMailTo(email))).expect(200);
    return email;
  }

  beforeAll(async () => {
    const databaseUrl = new URL(isolatedUrl!);
    if (databaseUrl.hostname !== '127.0.0.1' || databaseUrl.pathname !== '/projetassos_newsletter_test')
      throw new Error('Cette suite exige une base PostgreSQL locale et jetable projetassos_newsletter_test.');
    Object.assign(process.env, {
      NEWSLETTER_ENABLED: 'true', RESEND_API_KEY: apiKey, RESEND_SEGMENT_ID: 'segment-capsc',
      NEWSLETTER_FROM_EMAIL: 'newsletter@example.test', RESEND_WEBHOOK_SECRET: webhookSecret,
      RESEND_API_URL: 'http://127.0.0.1:9', NEWSLETTER_CAMPAIGN_MAX_AGE_HOURS: '24',
    });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(RuntimeConfig).useValue(testRuntimeConfig({
        databaseUrl, jwtSecret: randomBytes(32).toString('base64url'), trustProxyIp: '127.0.0.1',
        frontOrigin, apiOrigin: 'http://localhost:3000', avatarDirectory: 'storage/avatars',
      }))
      .overrideProvider(MailService).useValue({
        assertConfigured() {},
        async sendText(to: string, subject: string, text: string, html?: string) { mails.push({ to, subject, text, html }); },
      })
      .overrideProvider(NEWSLETTER_PROVIDER).useValue(provider)
      .compile();
    app = module.createNestApplication({ logger: false, rawBody: true });
    configureHttp(app);
    await app.init();
    prisma = app.get(PrismaService);
    worker = app.get(NewsletterWorker);
    config = app.get(NewsletterConfig);
    // Passages pilotés par les tests : les minuteurs périodiques sont arrêtés.
    clearInterval((app.get(ArticlesService) as unknown as { timer: NodeJS.Timeout }).timer);
    clearInterval((worker as unknown as { timer: NodeJS.Timeout }).timer);
    admin = await actor('ADMIN');
    member = await actor('USER');
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    // Annonces regroupées d'abord : elles référencent leur récapitulatif.
    await prisma.newsletterCampaign.deleteMany({ where: { digestId: { not: null } } });
    await prisma.newsletterCampaign.deleteMany();
    // Les tests historiques des campagnes portent sur l'envoi immédiat ; le récapitulatif a son bloc.
    await prisma.newsletterSettings.upsert({
      where: { id: 1 },
      create: { mode: 'INDIVIDUAL' },
      update: { mode: 'INDIVIDUAL', weekday: 6, sendMinute: 600, lastDigestAt: new Date() },
    });
    await prisma.newsletterSubscription.deleteMany();
    await prisma.newsletterWebhookEvent.deleteMany();
    provider.reset();
    mails.length = 0;
    // Quota global de la newsletter remis à zéro entre les tests (fenêtre d'une minute).
    app.get(NewsletterRateGuard, { strict: false }).onModuleDestroy();
    expect(config.state).toBe('READY');
  });

  describe('abonnement public', () => {
    it('confirme par lien unique, sans révéler l’existence d’un abonnement', async () => {
      const email = mailbox();
      const first = await subscribe(`  ${email.toUpperCase()} `).expect(202);
      expect(await row(email)).toMatchObject({ status: 'PENDING', userId: null, confirmedAt: null });
      expect(mails).toHaveLength(1);
      const mail = lastMailTo(email);
      expect(mail.subject).toContain('Confirmez votre abonnement');
      expect(mail.text).toContain(`${frontOrigin}/#/newsletter/confirmer?token=`);
      expect(mail.html).toContain('Confirmer mon abonnement');
      const token = tokenOf(mail);
      // Le jeton n'est stocké que haché.
      expect((await row(email))!.confirmTokenHash).not.toBe(token);

      // Nouvelle demande immédiate : même réponse, aucun nouvel e-mail (délai anti-harcèlement).
      const again = await subscribe(email).expect(202);
      expect(again.body).toEqual(first.body);
      expect(mails).toHaveLength(1);

      await confirm(token).expect(200);
      expect(await row(email)).toMatchObject({ status: 'ACTIVE', syncStatus: 'PENDING', confirmTokenHash: null });
      // Lien à usage unique.
      await confirm(token).expect(400);

      // Adresse déjà active : réponse identique, aucun e-mail, aucune ligne en double.
      const active = await subscribe(email).expect(202);
      expect(active.body).toEqual(first.body);
      expect(mails).toHaveLength(1);
      expect(await prisma.newsletterSubscription.count({ where: { email } })).toBe(1);
    });

    it('refuse les liens expirés ou inconnus et les adresses invalides', async () => {
      const email = mailbox();
      await subscribe(email).expect(202);
      const token = tokenOf(lastMailTo(email));
      await prisma.newsletterSubscription.update({ where: { email }, data: { confirmExpiresAt: new Date(Date.now() - 1000) } });
      await confirm(token).expect(400);
      await confirm('A'.repeat(43)).expect(400);
      await confirm('court').expect(400);
      expect((await row(email))!.status).toBe('PENDING');
      await subscribe('pas-une-adresse').expect(400);
      await from(api().post(`${prefix}/newsletter/subscriptions`)).send({ email: mailbox(), extra: 1 }).expect(400);
      // Protection CSRF : origine étrangère refusée.
      await from(api().post(`${prefix}/newsletter/subscriptions`)).set('Origin', 'https://pirate.example').send({ email: mailbox() }).expect(403);
    });

    it('ne crée qu’une ligne pour des demandes concurrentes', async () => {
      const email = mailbox();
      const responses = await Promise.all(Array.from({ length: 6 }, () => subscribe(email)));
      expect(responses.map(response => response.status)).toEqual(Array(6).fill(202));
      expect(await prisma.newsletterSubscription.count({ where: { email } })).toBe(1);
      expect(mails.filter(mail => mail.to === email)).toHaveLength(1);
    });

    it('limite les demandes par adresse IP', async () => {
      const statuses = [];
      for (let i = 0; i < 6; i++)
        statuses.push((await api().post(`${prefix}/newsletter/subscriptions`).set('X-Forwarded-For', '203.0.113.9').send({ email: mailbox() })).status);
      expect(statuses).toEqual([202, 202, 202, 202, 202, 429]);
    });

    it('inscriptions fermées quand la newsletter est désactivée ; désabonnement toujours possible', async () => {
      const state = config as unknown as { enabled: boolean };
      state.enabled = false;
      try {
        expect((await from(api().get(`${prefix}/newsletter/availability`)).expect(200)).body).toEqual({ available: false });
        await subscribe(mailbox()).expect(503);
        expect((await as(api().get(`${prefix}/newsletter/me`), member).expect(200)).body).toMatchObject({ available: false });
        await as(api().post(`${prefix}/newsletter/me`), member).expect(503);
        await as(api().delete(`${prefix}/newsletter/me`), member).expect(200);
        expect(mails).toHaveLength(0);
        expect(await prisma.newsletterSubscription.count()).toBe(0);
      } finally {
        state.enabled = true;
      }
      expect((await from(api().get(`${prefix}/newsletter/availability`)).expect(200)).body).toEqual({ available: true });
    });

    it('n’abonne à nouveau un désabonné que par une confirmation volontaire', async () => {
      const email = await activeSubscriber();
      await prisma.newsletterSubscription.update({ where: { email }, data: { status: 'UNSUBSCRIBED', unsubscribedAt: new Date() } });
      await subscribe(email).expect(202);
      expect((await row(email))!.status).toBe('UNSUBSCRIBED');
      await confirm(tokenOf(lastMailTo(email))).expect(200);
      expect(await row(email)).toMatchObject({ status: 'ACTIVE', unsubscribedAt: null });
    });
  });

  describe('comptes', () => {
    const register = (email: string, newsletter?: boolean) => from(api().post(`${prefix}/auth/register`))
      .send({ email, password, firstName: 'Lou', lastName: 'Arches', ...(newsletter !== undefined && { newsletter }) });
    const me = (token: string) => from(api().get(`${prefix}/newsletter/me`)).auth(token, { type: 'bearer' });

    it('inscription sans case : aucun abonnement ni e-mail', async () => {
      const email = mailbox();
      await register(email).expect(201);
      await register(mailbox(), false).expect(201);
      expect(await prisma.newsletterSubscription.count()).toBe(0);
      expect(mails).toHaveLength(0);
    });

    it('inscription avec case : confirmation par e-mail puis rattachement au compte', async () => {
      const email = mailbox();
      const created = await register(email, true).expect(201);
      const user = await prisma.user.findUniqueOrThrow({ where: { email } });
      expect(await row(email)).toMatchObject({ status: 'PENDING', userId: null, requestUserId: user.id });
      expect((await me(created.body.accessToken).expect(200)).body).toEqual({ status: 'PENDING', email, available: true });
      await confirm(tokenOf(lastMailTo(email))).expect(200);
      expect(await row(email)).toMatchObject({ status: 'ACTIVE', userId: user.id, requestUserId: null });
      expect((await me(created.body.accessToken).expect(200)).body.status).toBe('ACTIVE');
    });

    it('un échec d’envoi ne bloque jamais l’inscription', async () => {
      const mail = app.get(MailService) as unknown as { sendText: (...args: unknown[]) => Promise<void> };
      const original = mail.sendText;
      mail.sendText = () => Promise.reject(new Error('SMTP indisponible'));
      try {
        await register(mailbox(), true).expect(201);
      } finally {
        mail.sendText = original;
      }
    });

    it('abonné public puis compte local : aucune fuite, rattachement après preuve de contrôle', async () => {
      const email = await activeSubscriber();
      const created = await register(email).expect(201);
      const token = created.body.accessToken;
      // Le compte ne voit pas l'abonnement tant que l'adresse n'est pas prouvée.
      expect((await me(token).expect(200)).body.status).toBe('NONE');
      const requested = await from(api().post(`${prefix}/newsletter/me`)).auth(token, { type: 'bearer' }).expect(200);
      expect(requested.body.status).toBe('PENDING');
      expect((await row(email))!.status).toBe('ACTIVE');
      await confirm(tokenOf(lastMailTo(email))).expect(200);
      const user = await prisma.user.findUniqueOrThrow({ where: { email } });
      expect(await row(email)).toMatchObject({ status: 'ACTIVE', userId: user.id });
      expect(await prisma.newsletterSubscription.count({ where: { email } })).toBe(1);
    });

    it('compte Google : l’adresse vérifiée par Google active l’abonnement existant sans doublon', async () => {
      const email = mailbox();
      await subscribe(email).expect(202);
      const user = await prisma.user.create({ data: {
        email, googleId: randomUUID(), profile: { create: { firstName: 'Lou', lastName: 'Google' } },
      } });
      await prisma.$transaction(tx => subscribeVerifiedSignup(tx, user.id, email));
      expect(await row(email)).toMatchObject({ status: 'ACTIVE', userId: user.id, confirmTokenHash: null });
      expect(await prisma.newsletterSubscription.count({ where: { email } })).toBe(1);
    });

    it('Mon compte : désabonnement puis réabonnement volontaire', async () => {
      const subscriber = await actor('USER');
      await as(api().post(`${prefix}/newsletter/me`), subscriber).expect(200);
      await confirm(tokenOf(lastMailTo(subscriber.email))).expect(200);
      await worker.syncSubscriptions();
      expect(provider.segment.has(subscriber.email)).toBe(true);

      const left = await as(api().delete(`${prefix}/newsletter/me`), subscriber).expect(200);
      expect(left.body.status).toBe('UNSUBSCRIBED');
      await worker.syncSubscriptions();
      expect(provider.segment.has(subscriber.email)).toBe(false);
      expect(await row(subscriber.email)).toMatchObject({ status: 'UNSUBSCRIBED', syncStatus: 'SYNCED' });

      await as(api().post(`${prefix}/newsletter/me`), subscriber).expect(200);
      expect((await row(subscriber.email))!.status).toBe('UNSUBSCRIBED');
      await confirm(tokenOf(lastMailTo(subscriber.email))).expect(200);
      expect((await as(api().get(`${prefix}/newsletter/me`), subscriber).expect(200)).body.status).toBe('ACTIVE');
      await api().get(`${prefix}/newsletter/me`).expect(401);
    });

    it('changement d’adresse : l’abonnement reste sur l’ancienne adresse, détaché du compte', async () => {
      const subscriber = await actor('USER');
      await prisma.$transaction(tx => subscribeVerifiedSignup(tx, subscriber.id, subscriber.email));
      await prisma.$transaction(tx => detachOnEmailChange(tx, subscriber.id));
      expect(await row(subscriber.email)).toMatchObject({ status: 'ACTIVE', userId: null });
    });

    it('suppression du compte : l’abonnement rattaché est désabonné', async () => {
      const subscriber = await actor('USER');
      await prisma.$transaction(tx => subscribeVerifiedSignup(tx, subscriber.id, subscriber.email));
      await prisma.user.update({ where: { id: subscriber.id }, data: { status: 'SUSPENDED' } });
      // Suspension : abonnement inchangé.
      expect((await row(subscriber.email))!.status).toBe('ACTIVE');
      await app.get(AccountsService).delete({ userId: admin.id, sessionId: admin.sessionId, role: 'ADMIN' }, subscriber.id, true);
      expect(await row(subscriber.email)).toMatchObject({ status: 'UNSUBSCRIBED', userId: null, syncStatus: 'PENDING' });
    });
  });

  describe('webhooks Resend', () => {
    const updated = (email: string, unsubscribed: boolean, createdAt = new Date()) => ({
      type: 'contact.updated', created_at: createdAt.toISOString(),
      data: { id: randomUUID(), email, unsubscribed, segment_ids: [] },
    });

    it('applique un désabonnement signé une seule fois', async () => {
      const email = await activeSubscriber();
      const id = `msg_${randomUUID()}`;
      await signed(updated(email.toUpperCase(), true), { id }).expect(200);
      expect((await row(email))!.status).toBe('UNSUBSCRIBED');
      // Réabonnement volontaire, puis rejeu du même événement : sans effet.
      await subscribe(email).expect(202);
      await confirm(tokenOf(lastMailTo(email))).expect(200);
      await signed(updated(email, true), { id }).expect(200);
      expect((await row(email))!.status).toBe('ACTIVE');
    });

    it('refuse les signatures invalides ou périmées', async () => {
      const email = await activeSubscriber();
      await signed(updated(email, true), { secret: randomBytes(24) }).expect(403);
      await signed(updated(email, true), { at: Math.floor(Date.now() / 1000) - 600 }).expect(403);
      await api().post(`${prefix}/newsletter/webhooks/resend`).send(updated(email, true)).expect(403);
      expect((await row(email))!.status).toBe('ACTIVE');
      expect(await prisma.newsletterWebhookEvent.count()).toBe(0);
    });

    it('ignore les événements en retard, les réabonnements et les contacts d’autres projets', async () => {
      const email = await activeSubscriber();
      await signed(updated(email, true, new Date(Date.now() - 3_600_000))).expect(200);
      await signed(updated(email, false)).expect(200);
      await signed(updated(mailbox(), true)).expect(200);
      await signed({ type: 'email.delivered', created_at: new Date().toISOString(), data: { email } }).expect(200);
      expect((await row(email))!.status).toBe('ACTIVE');
      expect(await prisma.newsletterSubscription.count()).toBe(1);
    });

    it('Topic CAPSC : seul le retrait de ce Topic désabonne', async () => {
      const email = await activeSubscriber();
      const topics = (list: object[]) => ({ type: 'contact.topics.updated', created_at: new Date().toISOString(), data: { email, topics: list } });
      const state = config as unknown as { topicId?: string };
      state.topicId = 'topic-capsc';
      try {
        await signed(topics([{ id: 'topic-portfolio', subscription: 'opt_out' }])).expect(200);
        await signed(topics([{ id: 'topic-capsc', subscription: 'opt_in' }])).expect(200);
        expect((await row(email))!.status).toBe('ACTIVE');
        await signed(topics([{ id: 'topic-capsc', subscription: 'opt_out' }])).expect(200);
        expect((await row(email))!.status).toBe('UNSUBSCRIBED');
      } finally {
        state.topicId = undefined;
      }
    });

    it('traite la suppression du contact comme un désabonnement', async () => {
      const email = await activeSubscriber();
      await signed({ type: 'contact.deleted', created_at: new Date().toISOString(), data: { id: randomUUID(), email } }).expect(200);
      expect((await row(email))!.status).toBe('UNSUBSCRIBED');
    });
  });

  describe('campagnes', () => {
    const campaigns = () => prisma.newsletterCampaign.findMany({ orderBy: { createdAt: 'asc' } });

    it('annonce la première publication manuelle, une seule fois', async () => {
      await activeSubscriber();
      const article = await draft();
      await act(article.id, 'publish').expect(200);
      expect(await campaigns()).toMatchObject([{ articleId: article.id, articleTitle: 'Fête du village', status: 'PENDING' }]);
      await worker.tick();
      const [sent] = await campaigns();
      expect(sent).toMatchObject({ status: 'SENT', broadcastId: 'broadcast-1', attempts: 1 });
      const broadcast = provider.broadcasts.get('broadcast-1')!;
      expect(broadcast.sends).toBe(1);
      expect(broadcast.content.subject).toBe('Nouvel article : Fête du village');
      // Valeurs échappées, accolades retirées, lien construit depuis l'origine configurée.
      expect(broadcast.content.html).toContain('&lt;b&gt;place de l’église&lt;/b&gt; &amp;');
      expect(broadcast.content.html).toContain(`href="${frontOrigin}/#/actualites/${article.slug}"`);
      // Seul le vrai lien de désabonnement reste une variable Resend (accolades du contenu retirées).
      expect(broadcast.content.html.match(/\{\{\{RESEND_UNSUBSCRIBE_URL\}\}\}/g)).toHaveLength(1);
      expect(broadcast.content.text).toContain('Se désabonner de la newsletter : {{{RESEND_UNSUBSCRIBE_URL}}}');
      expect(broadcast.content.name.startsWith(`${article.id} · `)).toBe(true);

      // Nouvelle version, retrait, republication, corbeille et restauration : aucune nouvelle campagne.
      await prisma.articleVersion.create({ data: { articleId: article.id, kind: 'WORKING', title: 'Fête du village (modifiée)' } });
      await act(article.id, 'publish').expect(200);
      await act(article.id, 'unpublish').expect(200);
      await act(article.id, 'publish').expect(200);
      await act(article.id, 'trash').expect(200);
      await act(article.id, 'restore-published').expect(200);
      await worker.tick();
      expect(await prisma.newsletterCampaign.count()).toBe(1);
      expect(provider.count('createBroadcast')).toBe(1);
    });

    it('annonce la publication programmée à son échéance, mais jamais une restauration ni une archive', async () => {
      const scheduled = await draft('Concert de printemps');
      await prisma.article.update({ where: { id: scheduled.id }, data: { status: 'SCHEDULED', scheduledAt: new Date(Date.now() - 1000) } });
      const restored = await draft('Brouillon jeté');
      await prisma.article.update({ where: { id: restored.id }, data: { status: 'TRASHED' } });
      // Archive déjà publiée (import Overblog) : une version publique existe déjà.
      const archive = await prisma.article.create({ data: {
        slug: `archive-${randomUUID()}`, status: 'PUBLISHED', publishedAt: new Date('2015-05-01'),
        versions: { create: { kind: 'PUBLISHED', title: 'Archive 2015' } },
      } });
      await prisma.articleVersion.create({ data: { articleId: archive.id, kind: 'WORKING', title: 'Archive corrigée' } });

      await (app.get(ArticlesService) as unknown as { publishDue: () => Promise<void> }).publishDue();
      await act(restored.id, 'restore-published').expect(200);
      await act(archive.id, 'publish').expect(200);
      expect(await campaigns()).toMatchObject([{ articleId: scheduled.id, articleTitle: 'Concert de printemps' }]);
    });

    it('suspend la campagne tant qu’une désinscription n’est pas retirée du segment', async () => {
      const email = await activeSubscriber();
      await worker.syncSubscriptions();
      const { id } = (await row(email))!;
      await as(api().post(`${prefix}/admin/newsletter/subscriptions/${id}/unsubscribe`), admin).expect(204);
      const article = await draft();
      await act(article.id, 'publish').expect(200);
      provider.failNext('unsubscribe', 'REJECTED');
      await worker.tick();
      expect(await row(email)).toMatchObject({ status: 'UNSUBSCRIBED', syncStatus: 'FAILED' });
      expect((await campaigns())[0]).toMatchObject({ status: 'PENDING', attempts: 0, lastError: expect.stringContaining('Envoi suspendu') });
      expect(provider.count('createBroadcast')).toBe(0);
      expect(provider.segment.has(email)).toBe(true);
      expect((await as(api().get(`${prefix}/admin/newsletter/stats`), admin).expect(200)).body.unsubscribeSyncFailed).toBe(1);

      // Relance administrateur après correction : désinscription poussée, puis campagne envoyée.
      await as(api().post(`${prefix}/admin/newsletter/subscriptions/${id}/sync`), member).expect(403);
      await as(api().post(`${prefix}/admin/newsletter/subscriptions/${id}/sync`), admin).expect(204);
      await as(api().post(`${prefix}/admin/newsletter/subscriptions/${id}/sync`), admin).expect(409);
      await prisma.newsletterCampaign.updateMany({ data: { nextAttemptAt: new Date() } });
      await worker.tick();
      expect(provider.segment.has(email)).toBe(false);
      expect((await campaigns())[0]).toMatchObject({ status: 'SENT' });
    });

    it('réconciliation : un Broadcast déjà créé pour l’article n’est jamais recréé ni renvoyé', async () => {
      // Sauvegarde restaurée : la base ignore un Broadcast déjà envoyé pour cet article.
      const sent = await draft('Déjà annoncé');
      await act(sent.id, 'publish').expect(200);
      const previous = await provider.createBroadcast({ name: `${sent.id} · Déjà annoncé`, subject: 's', html: 'h', text: 't' });
      await provider.sendBroadcast(previous);
      // Arrêt brutal entre la création du brouillon et son enregistrement.
      const orphan = await draft('Brouillon orphelin');
      await act(orphan.id, 'publish').expect(200);
      const draftId = await provider.createBroadcast({ name: `${orphan.id} · Brouillon orphelin`, subject: 's', html: 'h', text: 't' });
      await worker.tick();
      expect(await prisma.newsletterCampaign.findUnique({ where: { articleId: sent.id } })).toMatchObject({ status: 'SENT', broadcastId: previous });
      expect(await prisma.newsletterCampaign.findUnique({ where: { articleId: orphan.id } })).toMatchObject({ status: 'SENT', broadcastId: draftId });
      expect(provider.count('createBroadcast')).toBe(2);
      expect(provider.broadcasts.get(previous)!.sends).toBe(1);
      expect(provider.broadcasts.get(draftId)!.sends).toBe(1);
    });

    it('ne crée aucune campagne pour les simples enregistrements de brouillon', async () => {
      await draft();
      expect(await prisma.newsletterCampaign.count()).toBe(0);
    });

    it('n’accumule pas d’envoi rétroactif quand la newsletter est inactive ou l’annonce trop ancienne', async () => {
      const article = await draft();
      await act(article.id, 'publish').expect(200);
      const state = config as unknown as { enabled: boolean };
      state.enabled = false;
      try {
        await worker.tick();
      } finally {
        state.enabled = true;
      }
      expect((await campaigns())[0]).toMatchObject({ status: 'SKIPPED', lastError: 'Newsletter désactivée.' });
      await worker.tick();
      expect(provider.count('createBroadcast')).toBe(0);

      const late = await draft('Annonce tardive');
      await act(late.id, 'publish').expect(200);
      await prisma.newsletterCampaign.updateMany({ where: { articleId: late.id }, data: { createdAt: new Date(Date.now() - 25 * 3_600_000) } });
      await worker.tick();
      expect(await prisma.newsletterCampaign.findUnique({ where: { articleId: late.id } })).toMatchObject({ status: 'SKIPPED' });
      expect(provider.count('createBroadcast')).toBe(0);
    });

    it('ignore un article retiré avant l’envoi', async () => {
      const article = await draft();
      await act(article.id, 'publish').expect(200);
      await act(article.id, 'unpublish').expect(200);
      await worker.tick();
      expect((await campaigns())[0]).toMatchObject({ status: 'SKIPPED', lastError: 'Article retiré de la publication avant l’envoi.' });
    });

    it('refus définitif : échec visible, relance administrateur sûre', async () => {
      const article = await draft();
      await act(article.id, 'publish').expect(200);
      provider.failNext('createBroadcast', 'REJECTED');
      await worker.tick();
      const [failed] = await campaigns();
      expect(failed).toMatchObject({ status: 'FAILED', broadcastId: null, lastError: 'Échec simulé (REJECTED).' });

      const listed = await as(api().get(`${prefix}/admin/newsletter/campaigns`), admin).expect(200);
      expect(listed.body.campaigns[0]).toMatchObject({ status: 'FAILED', retryable: true, broadcastCreated: false });
      expect(listed.body.campaigns[0]).not.toHaveProperty('broadcastId');
      await as(api().post(`${prefix}/admin/newsletter/campaigns/${failed.id}/retry`), member).expect(403);
      await as(api().post(`${prefix}/admin/newsletter/campaigns/${failed.id}/retry`), admin).expect(204);
      await worker.tick();
      expect((await campaigns())[0]).toMatchObject({ status: 'SENT', broadcastId: 'broadcast-1' });
      // Une campagne envoyée ne se relance pas.
      await as(api().post(`${prefix}/admin/newsletter/campaigns/${failed.id}/retry`), admin).expect(409);
    });

    it('résultat inconnu : relecture du Broadcast, jamais de second envoi', async () => {
      const article = await draft();
      await act(article.id, 'publish').expect(200);
      provider.failNext('sendBroadcast', 'UNKNOWN', true);
      await worker.tick();
      expect((await campaigns())[0]).toMatchObject({ status: 'UNCERTAIN', broadcastId: 'broadcast-1' });
      await prisma.newsletterCampaign.updateMany({ data: { nextAttemptAt: new Date() } });
      await worker.tick();
      expect((await campaigns())[0]).toMatchObject({ status: 'SENT' });
      expect(provider.broadcasts.get('broadcast-1')!.sends).toBe(1);
      expect(provider.count('sendBroadcast')).toBe(1);
      expect(provider.count('createBroadcast')).toBe(1);
    });

    it('requête non traitée (429) : nouvel envoi du même brouillon', async () => {
      const article = await draft();
      await act(article.id, 'publish').expect(200);
      provider.failNext('sendBroadcast', 'RETRY');
      await worker.tick();
      expect((await campaigns())[0]).toMatchObject({ status: 'SENDING', broadcastId: 'broadcast-1' });
      await prisma.newsletterCampaign.updateMany({ data: { nextAttemptAt: new Date() } });
      await worker.tick();
      expect((await campaigns())[0]).toMatchObject({ status: 'SENT' });
      expect(provider.count('createBroadcast')).toBe(1);
      expect(provider.broadcasts.get('broadcast-1')!.sends).toBe(1);
    });

    it('reprend après redémarrage un traitement interrompu, sans double création', async () => {
      const article = await draft();
      await act(article.id, 'publish').expect(200);
      // Simule un arrêt brutal après la création du Broadcast : bail expiré, état SENDING.
      const id = await provider.createBroadcast({ name: 'x', subject: 'x', html: 'x', text: 'x' });
      await prisma.newsletterCampaign.updateMany({ data: { status: 'SENDING', broadcastId: id, attempts: 1, lockedAt: new Date(Date.now() - 11 * 60_000) } });
      await worker.tick();
      expect((await campaigns())[0]).toMatchObject({ status: 'SENT', lockedAt: null });
      expect(provider.count('createBroadcast')).toBe(1);
      expect(provider.broadcasts.get(id)!.sends).toBe(1);
    });

    it('deux passages concurrents ne traitent la campagne qu’une fois', async () => {
      const article = await draft();
      await act(article.id, 'publish').expect(200);
      await Promise.all([worker.processCampaigns(), worker.processCampaigns(), worker.processCampaigns()]);
      expect(provider.count('createBroadcast')).toBe(1);
      expect((await campaigns())[0].status).toBe('SENT');
    });
  });

  describe('récapitulatif hebdomadaire', () => {
    const settingsService = () => app.get(NewsletterSettingsService);
    const principal = () => ({ userId: admin.id, sessionId: admin.sessionId, role: 'ADMIN' as const });
    // Horloge pilotée : échéance de référence samedi 19 décembre 2026 à 10 h (Paris), soit 9 h UTC.
    const slot = parisInstant('2026-12-19', 600);
    const previousSlot = parisInstant('2026-12-12', 600);
    const afterSlot = new Date(slot.getTime() + 60_000);
    const digests = () => prisma.newsletterCampaign.findMany({ where: { kind: 'DIGEST' }, orderBy: { createdAt: 'asc' } });
    const articleRows = () => prisma.newsletterCampaign.findMany({ where: { kind: 'ARTICLE' }, orderBy: { createdAt: 'asc' } });
    const weekly = (lastDigestAt = previousSlot) =>
      prisma.newsletterSettings.update({ where: { id: 1 }, data: { mode: 'WEEKLY', weekday: 6, sendMinute: 600, lastDigestAt } });
    /** Publie un article ; son annonce est datée de `at` (première publication). */
    async function published(title: string, at: Date) {
      const article = await draft(title);
      await act(article.id, 'publish').expect(200);
      await prisma.newsletterCampaign.updateMany({ where: { articleId: article.id }, data: { createdAt: at } });
      return article;
    }
    const hoursBefore = (hours: number, from = slot) => new Date(from.getTime() - hours * 3_600_000);
    /**
     * Exécute un passage du worker à l'instant simulé du scénario. `processCampaigns` juge le délai
     * maximal d'envoi d'après l'horloge réelle (`Date.now()`) : sans cela, une annonce datée par rapport
     * à l'échéance fixe deviendrait « expirée » dès que la date réelle dépasse cette échéance de 24 h.
     * Seul `Date` est simulé (minuteries réelles) ; PostgreSQL garde son horloge (baux, `next_attempt_at`).
     */
    async function workerAt<T>(instant: Date, pass: () => Promise<T>) {
      vi.useFakeTimers({ toFake: ['Date'], now: instant });
      try {
        return await pass();
      } finally {
        vi.useRealTimers();
      }
    }

    it('réglages par défaut, réservés aux administrateurs, validés et journalisés', async () => {
      await prisma.newsletterSettings.deleteMany();
      const read = await as(api().get(`${prefix}/admin/newsletter/settings`), admin).expect(200);
      expect(read.body).toMatchObject({ mode: 'WEEKLY', weekday: 6, time: '10:00', timeZone: 'Europe/Paris', pendingArticles: 0 });
      expect(new Date(read.body.nextDigestAt).getTime()).toBeGreaterThan(Date.now());
      await as(api().get(`${prefix}/admin/newsletter/settings`), member).expect(403);
      await from(api().get(`${prefix}/admin/newsletter/settings`)).expect(401);
      await as(api().put(`${prefix}/admin/newsletter/settings`), member).send({ mode: 'WEEKLY', weekday: 5, time: '18:30' }).expect(403);
      for (const body of [
        { mode: 'DAILY', weekday: 6, time: '10:00' }, { mode: 'WEEKLY', weekday: 0, time: '10:00' },
        { mode: 'WEEKLY', weekday: 8, time: '10:00' }, { mode: 'WEEKLY', weekday: 6, time: '24:00' },
        { mode: 'WEEKLY', weekday: 6, time: '9:00' }, { mode: 'WEEKLY', weekday: 6.5, time: '10:00' },
        { mode: 'WEEKLY', weekday: 6, time: '10:00', lastDigestAt: '2020-01-01' }, { mode: 'WEEKLY' },
      ])
        await as(api().put(`${prefix}/admin/newsletter/settings`), admin).send(body).expect(400);
      const saved = await as(api().put(`${prefix}/admin/newsletter/settings`), admin).send({ mode: 'WEEKLY', weekday: 5, time: '18:30' }).expect(200);
      expect(saved.body).toMatchObject({ mode: 'WEEKLY', weekday: 5, time: '18:30' });
      expect(await prisma.newsletterSettings.findUnique({ where: { id: 1 } })).toMatchObject({ mode: 'WEEKLY', weekday: 5, sendMinute: 1110 });
      const log = await prisma.activityLog.findFirst({ where: { target: 'NEWSLETTER', userId: admin.id }, orderBy: { createdAt: 'desc' } });
      expect(log?.description).toBe('Newsletter : récapitulatif hebdomadaire le vendredi à 18:30 (heure de Paris).');
      const individual = await as(api().put(`${prefix}/admin/newsletter/settings`), admin).send({ mode: 'INDIVIDUAL', weekday: 5, time: '18:30' }).expect(200);
      expect(individual.body).toMatchObject({ mode: 'INDIVIDUAL', nextDigestAt: null });
    });

    it('aucun courriel sans nouvel article ; l’échéance est tout de même marquée traitée', async () => {
      await activeSubscriber();
      await weekly();
      await worker.planDigest(afterSlot);
      await worker.processCampaigns(true);
      expect(await prisma.newsletterCampaign.count()).toBe(0);
      expect(provider.count('createBroadcast')).toBe(0);
      expect((await prisma.newsletterSettings.findUnique({ where: { id: 1 } }))!.lastDigestAt).toEqual(slot);
    });

    it('un article : attente jusqu’à l’échéance, puis un seul récapitulatif', async () => {
      await activeSubscriber();
      await weekly();
      const article = await published('Fête du village', hoursBefore(30));
      // Avant l'échéance : l'annonce attend, rien n'est créé chez Resend.
      await worker.planDigest(new Date(slot.getTime() - 1000));
      await worker.processCampaigns(true);
      expect(await articleRows()).toMatchObject([{ status: 'PENDING', broadcastId: null }]);
      expect(provider.count('createBroadcast')).toBe(0);

      await worker.planDigest(afterSlot);
      await worker.planDigest(afterSlot);
      const [digest] = await digests();
      expect(await digests()).toHaveLength(1);
      expect(digest).toMatchObject({ status: 'PENDING', articleId: null, periodStart: previousSlot, periodEnd: slot });
      expect(await articleRows()).toMatchObject([{ status: 'GROUPED', digestId: digest.id }]);
      await worker.processCampaigns(true);
      await worker.processCampaigns(true);
      expect((await digests())[0]).toMatchObject({ status: 'SENT', broadcastId: 'broadcast-1' });
      const broadcast = provider.broadcasts.get('broadcast-1')!;
      expect(broadcast.sends).toBe(1);
      expect(broadcast.content.subject).toBe('Les actualités de la semaine — CAPSC d\'Arches');
      expect(broadcast.content.name.startsWith(`${digest.id} · `)).toBe(true);
      expect(broadcast.content.html).toContain('1 nouvel article a été publié');
      expect(broadcast.content.html).toContain(`href="${frontOrigin}/#/actualites/${article.slug}"`);
      expect(broadcast.content.html.match(/\{\{\{RESEND_UNSUBSCRIBE_URL\}\}\}/g)).toHaveLength(1);
      expect(provider.count('createBroadcast')).toBe(1);

      // Modification puis republication de l'article : aucune nouvelle annonce.
      await prisma.articleVersion.create({ data: { articleId: article.id, kind: 'WORKING', title: 'Fête du village (modifiée)' } });
      await act(article.id, 'publish').expect(200);
      await act(article.id, 'unpublish').expect(200);
      await act(article.id, 'publish').expect(200);
      expect(await prisma.newsletterCampaign.count()).toBe(2);

      // Historique : seul le récapitulatif apparaît, avec son nombre d'articles.
      const listed = await as(api().get(`${prefix}/admin/newsletter/campaigns`), admin).expect(200);
      expect(listed.body.total).toBe(1);
      expect(listed.body.campaigns).toMatchObject([{ id: digest.id, kind: 'DIGEST', articleCount: 1, status: 'SENT' }]);
    });

    it('plusieurs articles : frontière exacte, publication programmée, retrait avant l’envoi', async () => {
      await activeSubscriber();
      await weekly();
      const first = await published('Assemblée générale', hoursBefore(200));
      const removed = await published('Article retiré', hoursBefore(50));
      const scheduled = await draft('Concert de printemps');
      await prisma.article.update({ where: { id: scheduled.id }, data: { status: 'SCHEDULED', scheduledAt: new Date(Date.now() - 1000) } });
      await (app.get(ArticlesService) as unknown as { publishDue: () => Promise<void> }).publishDue();
      await prisma.newsletterCampaign.updateMany({ where: { articleId: scheduled.id }, data: { createdAt: hoursBefore(2) } });
      // Publié à l'instant exact de l'échéance : semaine suivante.
      const boundary = await published('Publié à 10 h pile', slot);
      // Archive Overblog republiée : jamais dans la file.
      const archive = await prisma.article.create({ data: {
        slug: `archive-${randomUUID()}`, status: 'PUBLISHED', publishedAt: new Date('2015-05-01'),
        versions: { create: { kind: 'PUBLISHED', title: 'Archive 2015' } },
      } });
      await prisma.articleVersion.create({ data: { articleId: archive.id, kind: 'WORKING', title: 'Archive corrigée' } });
      await act(archive.id, 'publish').expect(200);

      await worker.planDigest(afterSlot);
      const [digest] = await digests();
      expect(await prisma.newsletterCampaign.count({ where: { digestId: digest.id } })).toBe(3);
      expect(await prisma.newsletterCampaign.findUnique({ where: { articleId: boundary.id } })).toMatchObject({ status: 'PENDING', digestId: null });
      expect(await prisma.newsletterCampaign.findUnique({ where: { articleId: archive.id } })).toBeNull();
      // Période élargie à l'annonce la plus ancienne (publiée avant l'échéance précédente).
      expect(digest.periodStart).toEqual(hoursBefore(200));

      await act(removed.id, 'unpublish').expect(200);
      await worker.processCampaigns(true);
      const content = provider.broadcasts.get('broadcast-1')!.content;
      expect(content.html).toContain('2 nouveaux articles ont été publiés');
      expect(content.html).not.toContain('Article retiré');
      expect(content.html).toContain('Assemblée générale');
      expect(content.html).toContain('Concert de printemps');
      expect(content.text).toContain(`/#/actualites/${first.slug}`);
      // L'annonce restée à la frontière part au récapitulatif suivant.
      const nextSlot = nextDigestSlot(afterSlot, { weekday: 6, sendMinute: 600 });
      await worker.planDigest(new Date(nextSlot.getTime() + 1000));
      expect(await digests()).toHaveLength(2);
      expect(await prisma.newsletterCampaign.findUnique({ where: { articleId: boundary.id } })).toMatchObject({ status: 'GROUPED' });
    });

    it('tous les articles retirés : récapitulatif écarté sans courriel', async () => {
      await activeSubscriber();
      await weekly();
      const article = await published('Annulé', hoursBefore(5));
      await worker.planDigest(afterSlot);
      await prisma.article.delete({ where: { id: article.id } });
      await worker.processCampaigns(true);
      expect((await digests())[0]).toMatchObject({ status: 'SKIPPED', lastError: 'Articles retirés de la publication avant l’envoi.' });
      expect(provider.count('createBroadcast')).toBe(0);
    });

    it('serveur arrêté : pas de série de récapitulatifs, échéance trop ancienne reportée sans perte', async () => {
      await activeSubscriber();
      // Trois semaines sans passage : un seul récapitulatif pour l'échéance la plus récente.
      await weekly(parisInstant('2026-11-28', 600));
      await published('Ancien', hoursBefore(400));
      await published('Récent', hoursBefore(3));
      await worker.planDigest(new Date(slot.getTime() + 3_600_000));
      expect(await digests()).toHaveLength(1);
      expect(await prisma.newsletterCampaign.count({ where: { status: 'GROUPED' } })).toBe(2);

      // Échéance manquée depuis plus de 24 h : aucun envoi tardif, les annonces attendent la suivante.
      await prisma.newsletterCampaign.deleteMany({ where: { digestId: { not: null } } });
      await prisma.newsletterCampaign.deleteMany();
      await weekly();
      const late = await published('En attente', hoursBefore(3));
      await worker.planDigest(new Date(slot.getTime() + 30 * 3_600_000));
      expect(await digests()).toHaveLength(0);
      expect((await prisma.newsletterSettings.findUnique({ where: { id: 1 } }))!.lastDigestAt).toEqual(slot);
      expect(await prisma.newsletterCampaign.findUnique({ where: { articleId: late.id } })).toMatchObject({ status: 'PENDING' });
      const nextSlot = nextDigestSlot(slot, { weekday: 6, sendMinute: 600 });
      await worker.planDigest(new Date(nextSlot.getTime() + 1000));
      expect(await digests()).toMatchObject([{ periodStart: hoursBefore(3), periodEnd: nextSlot }]);
    });

    it('passages concurrents : un seul récapitulatif et un seul envoi', async () => {
      await activeSubscriber();
      await weekly();
      await published('Concurrence', hoursBefore(5));
      await Promise.all([worker.planDigest(afterSlot), worker.planDigest(afterSlot), worker.planDigest(afterSlot)]);
      expect(await digests()).toHaveLength(1);
      await Promise.all([worker.processCampaigns(true), worker.processCampaigns(true), worker.processCampaigns(true)]);
      expect(provider.count('createBroadcast')).toBe(1);
      expect((await digests())[0].status).toBe('SENT');
    });

    it('reprise : Broadcast déjà créé pour le récapitulatif retrouvé, jamais recréé ni renvoyé', async () => {
      await activeSubscriber();
      await weekly();
      await published('Reprise', hoursBefore(5));
      await worker.planDigest(afterSlot);
      const [digest] = await digests();
      // Arrêt brutal entre la création du brouillon et son enregistrement.
      const orphan = await provider.createBroadcast({ name: `${digest.id} · Récapitulatif`, subject: 's', html: 'h', text: 't' });
      await worker.processCampaigns(true);
      expect((await digests())[0]).toMatchObject({ status: 'SENT', broadcastId: orphan });
      expect(provider.count('createBroadcast')).toBe(1);
      expect(provider.broadcasts.get(orphan)!.sends).toBe(1);
    });

    it('résultat inconnu puis refus : relecture, relance administrateur sûre', async () => {
      await activeSubscriber();
      await weekly();
      await published('Incertain', hoursBefore(5));
      await worker.planDigest(afterSlot);
      provider.failNext('sendBroadcast', 'UNKNOWN', true);
      await worker.processCampaigns(true);
      expect((await digests())[0]).toMatchObject({ status: 'UNCERTAIN', broadcastId: 'broadcast-1' });
      await prisma.newsletterCampaign.updateMany({ where: { kind: 'DIGEST' }, data: { nextAttemptAt: new Date() } });
      await worker.processCampaigns(true);
      expect((await digests())[0]).toMatchObject({ status: 'SENT' });
      expect(provider.broadcasts.get('broadcast-1')!.sends).toBe(1);

      await published('Refusé', hoursBefore(2, nextDigestSlot(slot, { weekday: 6, sendMinute: 600 })));
      await worker.planDigest(new Date(nextDigestSlot(slot, { weekday: 6, sendMinute: 600 }).getTime() + 1000));
      provider.failNext('createBroadcast', 'REJECTED');
      await worker.processCampaigns(true);
      const failed = (await digests())[1];
      expect(failed).toMatchObject({ status: 'FAILED' });
      const listed = await as(api().get(`${prefix}/admin/newsletter/campaigns`), admin).expect(200);
      expect(listed.body.campaigns.find((item: { id: string }) => item.id === failed.id)).toMatchObject({ retryable: true, kind: 'DIGEST' });
      await as(api().post(`${prefix}/admin/newsletter/campaigns/${failed.id}/retry`), admin).expect(204);
      await worker.processCampaigns(true);
      expect((await digests())[1]).toMatchObject({ status: 'SENT' });
      // Les annonces regroupées ne se relancent pas isolément.
      const grouped = await prisma.newsletterCampaign.findFirst({ where: { status: 'GROUPED' } });
      await as(api().post(`${prefix}/admin/newsletter/campaigns/${grouped!.id}/retry`), admin).expect(409);
    });

    it('désinscription non retirée du segment : récapitulatif suspendu', async () => {
      const email = await activeSubscriber();
      await worker.syncSubscriptions();
      const { id } = (await row(email))!;
      await as(api().post(`${prefix}/admin/newsletter/subscriptions/${id}/unsubscribe`), admin).expect(204);
      await weekly();
      await published('Suspendu', hoursBefore(5));
      await worker.planDigest(afterSlot);
      await worker.processCampaigns(true);
      expect((await digests())[0]).toMatchObject({ status: 'PENDING', lastError: expect.stringContaining('Envoi suspendu') });
      expect(provider.count('createBroadcast')).toBe(0);
      await worker.syncSubscriptions();
      await prisma.newsletterCampaign.updateMany({ where: { kind: 'DIGEST' }, data: { nextAttemptAt: new Date() } });
      await worker.processCampaigns(true);
      expect(provider.segment.has(email)).toBe(false);
      expect((await digests())[0]).toMatchObject({ status: 'SENT' });
    });

    it('newsletter inactive : aucune accumulation pour un envoi rétroactif', async () => {
      await weekly();
      await published('Inactive', hoursBefore(5));
      const state = config as unknown as { enabled: boolean };
      state.enabled = false;
      try {
        await worker.tick();
      } finally {
        state.enabled = true;
      }
      expect(await articleRows()).toMatchObject([{ status: 'SKIPPED' }]);
      await worker.planDigest(afterSlot);
      expect(await digests()).toHaveLength(0);
    });

    it('changement de jour ou d’heure : articles conservés pour le prochain récapitulatif, aucun envoi immédiat', async () => {
      await weekly();
      await published('En attente', hoursBefore(5));
      const now = new Date(slot.getTime() - 3_600_000);
      const view = await settingsService().update(principal(), { mode: 'WEEKLY', weekday: 3, time: '07:15' }, now);
      expect(view).toMatchObject({ mode: 'WEEKLY', weekday: 3, time: '07:15', pendingArticles: 1, nextDigestAt: '2026-12-23T06:15:00.000Z' });
      expect(await digests()).toHaveLength(0);
      // Nouvelle échéance antérieure à l'instant du changement (même semaine) : jamais rattrapée.
      await worker.planDigest(new Date(now.getTime() + 60_000));
      expect(await digests()).toHaveLength(0);
      await worker.planDigest(new Date('2026-12-23T06:16:00Z'));
      expect(await digests()).toHaveLength(1);
      expect(await articleRows()).toMatchObject([{ status: 'GROUPED' }]);
    });

    it('changement de réglage après une échéance non traitée : l’échéance passe d’abord', async () => {
      await weekly();
      await published('Avant changement', hoursBefore(5));
      await settingsService().update(principal(), { mode: 'WEEKLY', weekday: 1, time: '09:00' }, afterSlot);
      expect(await digests()).toMatchObject([{ periodEnd: slot }]);
      expect(await articleRows()).toMatchObject([{ status: 'GROUPED' }]);
    });

    it('hebdomadaire → immédiat : un récapitulatif de transition unique, puis envoi immédiat', async () => {
      await activeSubscriber();
      await weekly();
      await published('Premier', hoursBefore(40));
      await published('Second', hoursBefore(4));
      const now = new Date(slot.getTime() - 3_600_000);
      const view = await settingsService().update(principal(), { mode: 'INDIVIDUAL', weekday: 6, time: '10:00' }, now);
      expect(view).toMatchObject({ mode: 'INDIVIDUAL', nextDigestAt: null, pendingArticles: 0 });
      expect(await digests()).toMatchObject([{ periodEnd: now, articleTitle: expect.stringContaining('2 articles') }]);
      await worker.tick();
      expect(provider.count('createBroadcast')).toBe(1);
      expect((await digests())[0].status).toBe('SENT');
      // Les publications suivantes repartent une à une.
      await published('Troisième', new Date());
      await worker.tick();
      expect(provider.count('createBroadcast')).toBe(2);
      expect(provider.broadcasts.get('broadcast-2')!.content.subject).toBe('Nouvel article : Troisième');
    });

    it('annonce réservée par le worker au moment du passage à l’hebdomadaire : ni regroupée, ni doublée', async () => {
      await activeSubscriber();
      const inFlight = await published('En cours de traitement', hoursBefore(5));
      // Passage du worker encore en cours (mode immédiat) : bail actif, Broadcast pas encore enregistré.
      await prisma.newsletterCampaign.updateMany({ where: { articleId: inFlight.id }, data: { lockedAt: new Date() } });
      await settingsService().update(principal(), { mode: 'WEEKLY', weekday: 6, time: '10:00' }, hoursBefore(1));
      await worker.planDigest(afterSlot);
      // Le bail protège l'annonce : l'échéance passe sans la regrouper.
      expect(await digests()).toHaveLength(0);
      expect(await prisma.newsletterCampaign.findUnique({ where: { articleId: inFlight.id } })).toMatchObject({ status: 'PENDING', digestId: null });
      // Le passage en cours se termine : Broadcast créé et enregistré, puis envoyé par le passage suivant.
      const id = await provider.createBroadcast({ name: `${inFlight.id} · En cours`, subject: 's', html: 'h', text: 't' });
      await prisma.newsletterCampaign.updateMany({ where: { articleId: inFlight.id }, data: { status: 'SENDING', broadcastId: id, attempts: 1, lockedAt: null } });
      // Passage suivant juste après l'échéance : l'annonce (créée 5 h avant) est dans le délai maximal d'envoi.
      await workerAt(afterSlot, () => worker.processCampaigns(true));
      expect(await prisma.newsletterCampaign.findUnique({ where: { articleId: inFlight.id } })).toMatchObject({ status: 'SENT', broadcastId: id });
      // Échéance suivante : l'annonce déjà engagée n'entre jamais dans un récapitulatif.
      await worker.planDigest(new Date(nextDigestSlot(slot, { weekday: 6, sendMinute: 600 }).getTime() + 1000));
      expect(await digests()).toHaveLength(0);
      expect(provider.count('createBroadcast')).toBe(1);
      expect(provider.broadcasts.get(id)!.sends).toBe(1);
    });

    it('immédiat → hebdomadaire : une annonce déjà engagée se termine, les autres attendent le récapitulatif', async () => {
      await activeSubscriber();
      const engaged = await published('Engagée', new Date());
      const waiting = await published('En attente', new Date());
      const id = await provider.createBroadcast({ name: `${engaged.id} · Engagée`, subject: 's', html: 'h', text: 't' });
      await prisma.newsletterCampaign.updateMany({ where: { articleId: engaged.id }, data: { status: 'SENDING', broadcastId: id, attempts: 1 } });
      await as(api().put(`${prefix}/admin/newsletter/settings`), admin).send({ mode: 'WEEKLY', weekday: 6, time: '10:00' }).expect(200);
      await worker.tick();
      expect(await prisma.newsletterCampaign.findUnique({ where: { articleId: engaged.id } })).toMatchObject({ status: 'SENT', broadcastId: id });
      expect(await prisma.newsletterCampaign.findUnique({ where: { articleId: waiting.id } })).toMatchObject({ status: 'PENDING', broadcastId: null });
      expect(provider.count('createBroadcast')).toBe(1);
      expect(provider.broadcasts.get(id)!.sends).toBe(1);
      const settings = await as(api().get(`${prefix}/admin/newsletter/settings`), admin).expect(200);
      expect(settings.body.pendingArticles).toBe(1);
    });
  });

  describe('synchronisation et administration', () => {
    it('ne pousse que les abonnés confirmés, avec reprise après indisponibilité', async () => {
      const confirmed = await activeSubscriber();
      const pending = mailbox();
      await subscribe(pending).expect(202);
      provider.failNext('subscribe', 'RETRY');
      await worker.syncSubscriptions();
      expect(await row(confirmed)).toMatchObject({ syncStatus: 'PENDING', syncAttempts: 1, syncError: 'Échec simulé (RETRY).' });
      await prisma.newsletterSubscription.updateMany({ data: { syncNextAt: new Date() } });
      await worker.syncSubscriptions();
      expect(provider.segment).toEqual(new Set([confirmed]));
      expect(await row(confirmed)).toMatchObject({ syncStatus: 'SYNCED', syncError: null });
      expect(provider.calls.some(call => call.argument === pending)).toBe(false);
    });

    it('un changement pendant l’appel Resend n’est pas écrasé (comparaison de version)', async () => {
      const email = await activeSubscriber();
      const original = provider.subscribe.bind(provider);
      provider.subscribe = async (address: string) => {
        await original(address);
        await prisma.newsletterSubscription.update({ where: { email }, data: {
          status: 'UNSUBSCRIBED', unsubscribedAt: new Date(), syncVersion: { increment: 1 }, syncStatus: 'PENDING',
        } });
      };
      try {
        await worker.syncSubscriptions();
      } finally {
        provider.subscribe = original;
      }
      expect(await row(email)).toMatchObject({ status: 'UNSUBSCRIBED', syncStatus: 'PENDING' });
      await worker.syncSubscriptions();
      expect(provider.segment.has(email)).toBe(false);
      expect((await row(email))!.syncStatus).toBe('SYNCED');
    });

    it('administration : compteurs, liste filtrée, désabonnement journalisé, permissions', async () => {
      const active = await activeSubscriber();
      await subscribe(mailbox()).expect(202);
      const stats = await as(api().get(`${prefix}/admin/newsletter/stats`), admin).expect(200);
      expect(stats.body).toEqual({ active: 1, pending: 1, unsubscribed: 0, syncFailed: 0, unsubscribeSyncFailed: 0 });
      const list = await as(api().get(`${prefix}/admin/newsletter/subscriptions`).query({ status: 'ACTIVE' }), admin).expect(200);
      expect(list.body).toMatchObject({ total: 1, page: 1, totals: { tous: 2, actifs: 1 } });
      expect(list.body.subscriptions[0]).toMatchObject({ email: active, status: 'ACTIVE', hasAccount: false });
      expect(list.body.subscriptions[0]).not.toHaveProperty('confirmTokenHash');
      await as(api().get(`${prefix}/admin/newsletter/subscriptions`).query({ status: 'AUTRE' }), admin).expect(400);

      const id = list.body.subscriptions[0].id;
      await as(api().post(`${prefix}/admin/newsletter/subscriptions/${id}/unsubscribe`), member).expect(403);
      await from(api().post(`${prefix}/admin/newsletter/subscriptions/${id}/unsubscribe`)).expect(401);
      await as(api().post(`${prefix}/admin/newsletter/subscriptions/${id}/unsubscribe`), admin).expect(204);
      expect((await row(active))!.status).toBe('UNSUBSCRIBED');
      const log = await prisma.activityLog.findFirst({ where: { target: 'NEWSLETTER', targetId: id } });
      expect(log?.description).not.toContain(active);

      const configuration = await as(api().get(`${prefix}/admin/newsletter/config`), admin).expect(200);
      expect(configuration.body).toMatchObject({ state: 'READY', apiKeyConfigured: true, webhookConfigured: true });
      expect(JSON.stringify(configuration.body)).not.toContain(apiKey);
      expect(JSON.stringify(configuration.body)).not.toContain(webhookSecret);
      expect((await as(api().post(`${prefix}/admin/newsletter/config/check`), admin).expect(200)).body.ok).toBe(true);
      expect((await as(api().post(`${prefix}/admin/newsletter/config/check`), admin).expect(200)).body.ok).toBe(false);
      expect(provider.count('verify')).toBe(1);
      expect(provider.count('usage')).toBe(1);
    });

    it('vérification : consommation du compte affichée, indisponibilité sans effet sur la newsletter', async () => {
      const check = () => as(api().post(`${prefix}/admin/newsletter/config/check`), admin).expect(200);
      const controller = app.get(AdminNewsletterController) as unknown as { checks: RequestLimit };
      controller.checks = new RequestLimit(1, 1, 10_000);
      provider.usageResult = { contacts: { used: 12, limit: 1000 }, emailsDaily: { used: 3, limit: null } };
      const first = await check();
      expect(first.body).toMatchObject({ ok: true, usage: { contacts: { used: 12, limit: 1000 }, emailsDaily: { used: 3, limit: null } } });
      expect(Date.parse(first.body.checkedAt)).toBeGreaterThan(0);
      controller.checks = new RequestLimit(1, 1, 10_000);
      provider.failNext('usage', 'RETRY');
      const second = await check();
      expect(second.body).toMatchObject({ ok: true, usage: null, usageMessage: 'Consommation indisponible (Échec simulé (RETRY).)' });
    });

    it('purge les demandes expirées et les désabonnements anciens déjà synchronisés', async () => {
      const expired = mailbox();
      await subscribe(expired).expect(202);
      const old = await activeSubscriber();
      const recent = await activeSubscriber();
      await prisma.newsletterSubscription.update({ where: { email: expired }, data: { confirmExpiresAt: new Date(Date.now() - 1000) } });
      await prisma.newsletterSubscription.update({ where: { email: old }, data: { status: 'UNSUBSCRIBED', syncStatus: 'SYNCED', unsubscribedAt: new Date(Date.now() - 31 * 86_400_000) } });
      await prisma.newsletterWebhookEvent.create({ data: { id: 'msg_ancien', receivedAt: new Date(Date.now() - 8 * 86_400_000) } });
      await purgeNewsletter(prisma, new Date());
      expect(await row(expired)).toBeNull();
      expect(await row(old)).toBeNull();
      expect(await row(recent)).not.toBeNull();
      expect(await prisma.newsletterWebhookEvent.count()).toBe(0);
    });
  });

  describe('révocation concurrente des droits d’administration', () => {
    /**
     * La ligne `users` de l'administrateur est verrouillée par une transaction concurrente qui le rétrograde.
     * La requête a déjà franchi les gardes (rôle encore ADMIN) ; lockAdmin l'attend puis relit le rôle sous
     * verrou : l'écriture est refusée, sans effet ni trace.
     */
    async function demotedDuring(revoked: Actor, path: string) {
      const barrier = new pg.Client({ connectionString: isolatedUrl });
      await barrier.connect();
      try {
        const { rows: [{ pid }] } = await barrier.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
        await barrier.query('BEGIN');
        await barrier.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [revoked.id]);
        const pending = as(api().post(`${prefix}${path}`), revoked).then(response => response);
        for (const start = Date.now(); ;) {
          const [{ blocked }] = await prisma.$queryRaw<{ blocked: number }[]>`
            SELECT count(*)::int AS blocked FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`;
          if (blocked > 0) break;
          if (Date.now() - start > 10_000) throw new Error('La requête n’a pas attendu le verrou de l’administrateur.');
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        await barrier.query(`UPDATE users SET role = 'USER' WHERE id = $1`, [revoked.id]);
        await barrier.query('COMMIT');
        expect((await pending).status).toBe(403);
      } finally {
        await barrier.end();
      }
      expect(await prisma.activityLog.count({ where: { userId: revoked.id } })).toBe(0);
    }

    it('désinscription par un administrateur rétrogradé : refusée', async () => {
      const email = await activeSubscriber();
      const { id } = (await row(email))!;
      await demotedDuring(await actor('ADMIN'), `/admin/newsletter/subscriptions/${id}/unsubscribe`);
      expect(await row(email)).toMatchObject({ status: 'ACTIVE' });
    });

    it('relance de synchronisation par un administrateur rétrogradé : refusée', async () => {
      const email = await activeSubscriber();
      const { id } = await prisma.newsletterSubscription.update({ where: { email }, data: { syncStatus: 'FAILED', syncError: 'Échec simulé.' } });
      await demotedDuring(await actor('ADMIN'), `/admin/newsletter/subscriptions/${id}/sync`);
      expect(await row(email)).toMatchObject({ syncStatus: 'FAILED', syncError: 'Échec simulé.' });
    });

    it('relance de campagne par un administrateur rétrogradé : refusée, aucun envoi', async () => {
      await activeSubscriber();
      const article = await draft();
      await act(article.id, 'publish').expect(200);
      provider.failNext('createBroadcast', 'REJECTED');
      await worker.tick();
      const failed = await prisma.newsletterCampaign.findFirstOrThrow({ where: { articleId: article.id } });
      expect(failed.status).toBe('FAILED');
      await demotedDuring(await actor('ADMIN'), `/admin/newsletter/campaigns/${failed.id}/retry`);
      await worker.tick();
      expect(await prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: failed.id } })).toMatchObject({ status: 'FAILED' });
      expect(provider.count('createBroadcast')).toBe(1);
    });
  });
});
