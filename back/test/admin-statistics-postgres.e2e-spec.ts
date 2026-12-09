import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { TrafficService, trafficDay, trafficPeriodStart } from '../src/admin/traffic.js';
import { AuthRetentionService } from '../src/auth/auth-retention.service.js';
import { SessionService } from '../src/auth/session.service.js';
import { RuntimeConfig } from '../src/config/runtime.module.js';
import { configureHttp } from '../src/http.js';
import { PrismaService } from '../src/prisma/prisma.module.js';
import { testRuntimeConfig } from './support/runtime-config.js';

const isolatedUrl = process.env.PROJETASSOS_STATISTICS_TEST_DATABASE_URL;
const apiPrefix = '/api/v1';
const bearer = { type: 'bearer' as const };
type ArticleStatus = 'DRAFT' | 'PUBLISHED' | 'SCHEDULED' | 'TRASHED';

describe.skipIf(!isolatedUrl)('Statistiques et rétention sur PostgreSQL isolé', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let sessions: SessionService;
  let traffic: TrafficService;
  let adminToken: string;
  let memberToken: string;

  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    const database = new URL(isolatedUrl!);
    if (database.hostname !== '127.0.0.1' || database.pathname !== '/projetassos_statistics_test')
      throw new Error('Utiliser exclusivement la base locale jetable projetassos_statistics_test.');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(RuntimeConfig).useValue(testRuntimeConfig({
        databaseUrl: database, jwtSecret: randomBytes(32).toString('hex'),
        frontOrigin: 'http://localhost:5173', apiOrigin: 'http://localhost:3000', trustProxyIp: '127.0.0.1',
      })).compile();
    app = module.createNestApplication({ logger: false });
    configureHttp(app);
    await app.init();
    prisma = app.get(PrismaService);
    sessions = app.get(SessionService);
    traffic = app.get(TrafficService);
    adminToken = await access((await makeUser('ADMIN')).id);
    memberToken = await access((await makeUser('USER')).id);
  });

  afterAll(async () => { await app?.close(); });

  function makeUser(role: 'ADMIN' | 'USER', status: 'ACTIVE' | 'SUSPENDED' = 'ACTIVE') {
    return prisma.user.create({ data: {
      email: `${randomUUID()}@example.test`, googleId: randomUUID(), role, status,
      profile: { create: { firstName: 'Bastien', lastName: 'Compteur' } },
    } });
  }

  async function access(userId: string) {
    const issued = await prisma.$transaction(tx => sessions.create(tx, userId));
    return (await sessions.access(userId, issued.session.id)).accessToken;
  }

  function makeArticle(status: ArticleStatus, title: string, scheduledAt?: Date) {
    const published = status === 'PUBLISHED';
    return prisma.article.create({ data: {
      slug: `statistiques-${randomUUID()}`, status, scheduledAt,
      publishedAt: published ? new Date() : null,
      versions: { create: { kind: published ? 'PUBLISHED' : 'WORKING', title, authorNameFormat: 'ADMIN' } },
    } });
  }

  const message = (isRead: boolean) => prisma.contactMessage.create({ data: {
    firstName: 'Lou', lastName: 'Contact', email: `${randomUUID()}@example.test`, subject: 'Question', message: 'Bonjour', isRead,
  } });

  describe('Tableau de bord administratif', () => {
    const overview = async () => (await api().get(`${apiPrefix}/admin/overview`).auth(adminToken, bearer).expect(200)).body;

    it('réserve la synthèse aux administrateurs et expose tous les compteurs, même à zéro', async () => {
      await api().get(`${apiPrefix}/admin/overview`).expect(401);
      await api().get(`${apiPrefix}/admin/overview`).auth(memberToken, bearer).expect(403);
      const body = await overview();
      // Les statuts sans article et les rôles sans compte valent 0 : l'interface n'a pas à les deviner.
      expect(Object.keys(body.accounts).sort()).toEqual(['ADMIN', 'USER']);
      expect(Object.keys(body.articles).sort()).toEqual(['DRAFT', 'PUBLISHED', 'SCHEDULED', 'TRASHED']);
      for (const value of [...Object.values(body.accounts), ...Object.values(body.articles), body.suspended, body.comments, body.unreadMessages, body.media])
        expect(Number.isInteger(value)).toBe(true);
      expect(Array.isArray(body.scheduled) && Array.isArray(body.recent)).toBe(true);
    });

    it('suit les créations, modifications et suppressions de comptes, articles, commentaires et messages', async () => {
      const before = await overview();
      const suspended = await makeUser('USER', 'SUSPENDED');
      await makeUser('USER');
      await makeUser('ADMIN');
      const later = new Date(Date.now() + 2 * 86_400_000);
      const sooner = new Date(Date.now() + 86_400_000);
      const draft = await makeArticle('DRAFT', 'Brouillon compté');
      const published = await makeArticle('PUBLISHED', 'Article compté');
      const scheduledLater = await makeArticle('SCHEDULED', 'Programmé en second', later);
      const scheduledSooner = await makeArticle('SCHEDULED', 'Programmé en premier', sooner);
      await makeArticle('TRASHED', 'Article en corbeille');
      const kept = await prisma.comment.create({ data: { articleId: published.id, userId: suspended.id, content: 'Compté' } });
      // Un commentaire retiré reste une ligne de commentaire : le compteur couvre tous les statuts.
      const removed = await prisma.comment.create({ data: { articleId: published.id, content: null, status: 'DELETED_BY_ADMIN' } });
      const unread = await message(false);
      await message(false);
      await message(true);

      const after = await overview();
      expect(after.accounts).toEqual({ ADMIN: before.accounts.ADMIN + 1, USER: before.accounts.USER + 2 });
      expect(after.suspended).toBe(before.suspended + 1);
      expect(after.articles).toEqual({
        DRAFT: before.articles.DRAFT + 1, PUBLISHED: before.articles.PUBLISHED + 1,
        SCHEDULED: before.articles.SCHEDULED + 2, TRASHED: before.articles.TRASHED + 1,
      });
      expect(after.comments).toBe(before.comments + 2);
      expect(after.unreadMessages).toBe(before.unreadMessages + 2);
      // Les programmations sont triées par date de publication prévue et titrées par leur version de travail.
      const scheduled = after.scheduled.filter((item: { id: string }) => [scheduledSooner.id, scheduledLater.id].includes(item.id));
      expect(scheduled).toEqual([
        { id: scheduledSooner.id, scheduledAt: sooner.toISOString(), title: 'Programmé en premier' },
        { id: scheduledLater.id, scheduledAt: later.toISOString(), title: 'Programmé en second' },
      ]);
      expect(after.scheduled.map((item: { id: string }) => item.id)).not.toContain(draft.id);

      await prisma.contactMessage.update({ where: { id: unread.id }, data: { isRead: true } });
      await prisma.article.update({ where: { id: published.id }, data: { status: 'TRASHED' } });
      await prisma.comment.delete({ where: { id: removed.id } });
      await prisma.user.update({ where: { id: suspended.id }, data: { status: 'ACTIVE' } });
      const changed = await overview();
      expect(changed.unreadMessages).toBe(before.unreadMessages + 1);
      expect(changed.articles).toMatchObject({ PUBLISHED: before.articles.PUBLISHED, TRASHED: before.articles.TRASHED + 2 });
      expect(changed.comments).toBe(before.comments + 1);
      expect(changed.suspended).toBe(before.suspended);

      // Suppression d'un compte : ses commentaires restent, anonymisés par la clé étrangère.
      await prisma.user.delete({ where: { id: suspended.id } });
      const final = await overview();
      expect(final.accounts.USER).toBe(before.accounts.USER + 1);
      expect(final.comments).toBe(before.comments + 1);
      expect(await prisma.comment.findUniqueOrThrow({ where: { id: kept.id } })).toMatchObject({ userId: null });
    });
  });

  describe('Rapport de fréquentation', () => {
    // Date de référence fixe : le rapport accepte l'instant de calcul, ce qui rend les bornes déterministes.
    const now = new Date('2026-06-15T10:00:00Z');
    const today = trafficDay(now);
    const day = (offset: number) => trafficPeriodStart(today, offset + 1);
    const iso = (date: Date) => date.toISOString().slice(0, 10);
    const view = (when: Date, page: 'HOME' | 'CONTACT' | 'ARTICLE', articleId?: string, newVisit = false) =>
      traffic.record({ page, articleId, newVisit, consent: true }, when);

    it('rend un rapport vide et cohérent sans aucune mesure', async () => {
      // Base jetable propre à cette suite : on repart d'agrégats vides.
      await prisma.trafficDaily.deleteMany();
      for (const days of [7, 30, 90])
        expect(await traffic.report(days, now)).toEqual({ totals: { pageViews: 0, visits: 0 }, series: [], pages: [], articles: [] });
    });

    it('commence la série au premier jour mesuré et respecte les bornes de chaque période', async () => {
      await prisma.trafficDaily.deleteMany();
      await view(day(2), 'HOME', undefined, true);
      await view(day(0), 'CONTACT');
      // Mesure commencée il y a trois jours : la série ne remonte pas avant, même sur sept jours.
      const recent = await traffic.report(7, now);
      expect(recent.series.map((row: { day: string }) => row.day)).toEqual([iso(day(2)), iso(day(1)), iso(day(0))]);
      expect(recent.series[1]).toEqual({ day: iso(day(1)), pageViews: 0, visits: 0 });
      expect(recent.totals).toEqual({ pageViews: 2, visits: 1 });

      // Premier jour de la période (J-6) inclus, veille de la période (J-7) exclue.
      await view(day(6), 'HOME');
      await view(day(7), 'HOME', undefined, true);
      const week = await traffic.report(7, now);
      expect(week.series).toHaveLength(7);
      expect(week.series[0].day).toBe(iso(day(6)));
      expect(week.totals).toEqual({ pageViews: 3, visits: 1 });
      const month = await traffic.report(30, now);
      expect(month.series).toHaveLength(8);
      expect(month.series[0]).toEqual({ day: iso(day(7)), pageViews: 1, visits: 1 });
      expect(month.totals).toEqual({ pageViews: 4, visits: 2 });
      expect(month.pages).toEqual([{ page: 'HOME', pageViews: 3 }, { page: 'CONTACT', pageViews: 1 }]);

      // Le lendemain, la fenêtre glisse : J-6 devient la veille de la période.
      const tomorrow = new Date(now.getTime() + 86_400_000);
      const next = await traffic.report(7, tomorrow);
      expect(next.series[0].day).toBe(iso(day(5)));
      expect(next.series.at(-1)).toEqual({ day: iso(trafficPeriodStart(today, 0)), pageViews: 0, visits: 0 });
      expect(next.totals).toEqual({ pageViews: 2, visits: 1 });
    });

    it('classe les dix articles les plus consultés et conserve les vues d’un article retiré', async () => {
      await prisma.trafficDaily.deleteMany();
      const articles = [];
      for (let index = 0; index < 11; index++) articles.push(await makeArticle('PUBLISHED', `Classement ${index}`));
      // Onze articles pour dix places ; les deux derniers sont ex æquo pour vérifier le départage par identifiant.
      const expectedViews = [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 11];
      for (const [index, article] of articles.entries())
        for (let count = 0; count < expectedViews[index]; count++) await view(day(1), 'ARTICLE', article.id);
      const ranking = (await traffic.report(7, now)).articles;
      expect(ranking).toHaveLength(10);
      const expected = articles
        .map((article, index) => ({ id: article.id, title: `Classement ${index}`, pageViews: expectedViews[index] }))
        .sort((a, b) => b.pageViews - a.pageViews || a.id.localeCompare(b.id))
        .slice(0, 10);
      expect(ranking).toEqual(expected);
      expect(ranking.map((row: { id: string }) => row.id)).not.toContain(articles[0].id);

      // Retiré de la publication : ses vues restent comptées, sous un titre neutre.
      const withdrawn = articles[10];
      await prisma.article.update({ where: { id: withdrawn.id }, data: { status: 'TRASHED' } });
      const after = await traffic.report(7, now);
      expect(after.articles).toContainEqual({ id: withdrawn.id, title: 'Article retiré', pageViews: 11 });
      expect(after.totals.pageViews).toBe(expectedViews.reduce((sum, value) => sum + value, 0));
      // Aucune nouvelle vue n'est comptée pour un article qui n'est plus publié.
      await view(day(0), 'ARTICLE', withdrawn.id);
      expect((await traffic.report(7, now)).totals.pageViews).toBe(after.totals.pageViews);
    });
  });

  describe('Purge de rétention', () => {
    it('purge jetons, sessions et dossiers de modération échus, conserve le reste et reste idempotente', async () => {
      const owner = await makeUser('USER');
      const author = await makeUser('USER');
      const article = await makeArticle('PUBLISHED', 'Article des dossiers');
      const ms = Date.now();
      // Création antérieure à l'échéance : les contraintes *_dates_coherentes l'exigent.
      const createdAt = new Date(ms - 2 * 3_600_000);
      const token = (expiresAt: Date, consumed = false) => prisma.accountToken.create({ data: {
        userId: owner.id, purpose: 'PASSWORD_RESET', tokenHash: randomBytes(32).toString('hex'), createdAt, expiresAt,
        consumedAt: consumed ? new Date(ms - 1_000) : null,
      } });
      const expiredToken = await token(new Date(ms - 60_000));
      const validToken = await token(new Date(ms + 3_600_000));
      const consumedToken = await token(new Date(ms + 3_600_000), true);
      const session = (expiresAt: Date) => prisma.session.create({ data: { userId: owner.id, createdAt, expiresAt } });
      const expiredSession = await session(new Date(ms - 60_000));
      const validSession = await session(new Date(ms + 3_600_000));

      // Dossier de modération : le commentaire retiré reste en place (avec ses réponses), seul le dossier
      // nominatif disparaît après six mois. Les âges sont posés par l'horloge PostgreSQL.
      async function moderated(age: string, margin = '0') {
        const comment = await prisma.comment.create({ data: { articleId: article.id, userId: author.id, content: null, status: 'DELETED_BY_ADMIN' } });
        await prisma.commentEdit.create({ data: { commentId: comment.id, content: 'Version antérieure' } });
        const reply = await prisma.comment.create({ data: { articleId: article.id, parentId: comment.id, userId: owner.id, content: 'Réponse conservée' } });
        await prisma.$executeRaw`
          INSERT INTO comment_moderations (comment_id, reason, content, created_at)
          VALUES (${comment.id}::uuid, 'SPAM', 'Texte retiré', now() - ${age}::interval + ${margin}::interval)`;
        return { comment, reply };
      }
      const old = await moderated('7 months');
      const limit = await moderated('6 months');
      const recent = await moderated('6 months', '1 hour');

      const before = await businessCounts();
      const retention = app.get(AuthRetentionService);
      await retention['purge']();
      const state = async () => ({
        tokens: (await prisma.accountToken.findMany({ where: { userId: owner.id }, select: { id: true } })).map(row => row.id).sort(),
        sessions: (await prisma.session.findMany({ where: { userId: owner.id }, select: { id: true } })).map(row => row.id).sort(),
        moderations: (await prisma.commentModeration.findMany({
          where: { commentId: { in: [old, limit, recent].map(item => item.comment.id) } }, select: { commentId: true },
        })).map(row => row.commentId).sort(),
        comments: await prisma.comment.findMany({
          where: { id: { in: [old, limit, recent].flatMap(item => [item.comment.id, item.reply.id]) } },
          select: { id: true, userId: true, status: true, _count: { select: { edits: true } } }, orderBy: { id: 'asc' },
        }),
      });
      const purged = await state();
      expect(purged.tokens).toEqual([validToken.id, consumedToken.id].sort());
      expect(purged.tokens).not.toContain(expiredToken.id);
      expect(purged.sessions).toEqual([validSession.id]);
      expect(purged.sessions).not.toContain(expiredSession.id);
      expect(purged.moderations).toEqual([recent.comment.id]);
      const byId = new Map(purged.comments.map(row => [row.id, row]));
      for (const { comment, reply } of [old, limit]) {
        // Le dossier échu est effacé : auteur dissocié et versions antérieures supprimées, placeholder et réponse conservés.
        expect(byId.get(comment.id)).toMatchObject({ userId: null, status: 'DELETED_BY_ADMIN', _count: { edits: 0 } });
        expect(byId.get(reply.id)).toMatchObject({ userId: owner.id, status: 'PUBLISHED' });
      }
      expect(byId.get(recent.comment.id)).toMatchObject({ userId: author.id, _count: { edits: 1 } });

      // Relancer la purge ne change plus rien et ne touche à aucune donnée métier.
      await retention['purge']();
      expect(await state()).toEqual(purged);
      expect(await businessCounts()).toEqual(before);
    });
  });

  /** Données métier hors du périmètre de la rétention : elles ne doivent jamais diminuer. */
  async function businessCounts() {
    return {
      users: await prisma.user.count(),
      articles: await prisma.article.count(),
      comments: await prisma.comment.count(),
      messages: await prisma.contactMessage.count(),
      journal: await prisma.activityLog.count(),
    };
  }
});
