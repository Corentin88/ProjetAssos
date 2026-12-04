import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { TrafficService, trafficDay, trafficPeriodStart } from '../src/admin/traffic.js';
import { SessionService } from '../src/auth/session.service.js';
import { AuthRetentionService } from '../src/auth/auth-retention.service.js';
import { RuntimeConfig } from '../src/config/runtime.module.js';
import { configureHttp } from '../src/http.js';
import { PrismaService } from '../src/prisma/prisma.module.js';

const isolatedUrl = process.env.PROJETASSOS_V1B_TEST_DATABASE_URL;
const origin = 'http://localhost:5173';
const apiPrefix = '/api/v1';

describe.skipIf(!isolatedUrl)('Recette V1B sur PostgreSQL isolé', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let sessions: SessionService;
  let traffic: TrafficService;
  let adminId: string;
  let memberId: string;
  let adminToken: string;
  let memberToken: string;

  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    const database = new URL(isolatedUrl!);
    if (database.hostname !== '127.0.0.1' || database.pathname !== '/projetassos_v1b_diagnostic')
      throw new Error('Utiliser exclusivement la base locale jetable projetassos_v1b_diagnostic.');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(RuntimeConfig).useValue({
        databaseUrl: database, jwtSecret: randomBytes(32).toString('hex'),
        frontOrigin: origin, apiOrigin: 'http://localhost:3000',
      }).compile();
    app = module.createNestApplication();
    configureHttp(app);
    await app.init();
    prisma = app.get(PrismaService);
    sessions = app.get(SessionService);
    traffic = app.get(TrafficService);
    adminId = await makeUser('ADMIN');
    memberId = await makeUser('USER');
    adminToken = (await connect(adminId)).token;
    memberToken = (await connect(memberId)).token;
  });

  afterAll(async () => { await app?.close(); });

  async function makeUser(role: 'ADMIN' | 'USER') {
    const user = await prisma.user.create({ data: {
      email: `${randomUUID()}@example.test`, googleId: randomUUID(), role,
      profile: { create: { firstName: 'Émilie', lastName: 'Arches', publicNameFormat: 'ADMIN' } },
    } });
    return user.id;
  }

  async function connect(userId: string) {
    const session = await prisma.$transaction(tx => sessions.create(tx, userId));
    return { ...session, token: (await sessions.access(userId, session.session.id)).accessToken };
  }

  async function makeArticle(title: string, status: 'DRAFT' | 'PUBLISHED', userId?: string) {
    return prisma.article.create({
      data: {
        slug: randomUUID(), status, userId,
        publishedAt: status === 'PUBLISHED' ? new Date() : null,
        versions: { create: { kind: status === 'PUBLISHED' ? 'PUBLISHED' : 'WORKING', title, authorNameFormat: 'ADMIN' } },
      },
    });
  }

  it('applique le statut au nom du profil et préserve le format des auteurs historiques', async () => {
    const targetId = await makeUser('ADMIN');
    const target = await connect(targetId);
    const article = await makeArticle('Article signé', 'PUBLISHED', targetId);
    await prisma.comment.create({ data: { userId: targetId, articleId: article.id, content: 'Commentaire historique.' } });
    await prisma.comment.create({ data: { userId: targetId, articleId: article.id, content: 'Commentaire signé.', publicNameFormat: 'ADMIN' } });
    const profile = (id: string) => api().get(`${apiPrefix}/profiles/${id}`).auth(memberToken, { type: 'bearer' }).expect(200);
    const own = (token: string) => api().get(`${apiPrefix}/profiles/me`).auth(token, { type: 'bearer' });
    const changeStatus = (status: 'SUSPENDED' | 'ACTIVE') => api().patch(`${apiPrefix}/users/${targetId}/status`)
      .auth(adminToken, { type: 'bearer' }).send({ status }).expect(204);

    expect((await profile(targetId)).body.publicName).toBe('Admin');
    expect((await own(target.token).expect(200)).body.publicNameFormat).toBe('ADMIN');
    expect((await profile(memberId)).body.publicName).toBe('Émilie A.');
    expect((await own(memberToken).expect(200)).body.publicNameFormat).toBe('INITIAL');
    await changeStatus('SUSPENDED');
    expect((await profile(targetId)).body.publicName).toBe('Émilie A.');
    await own(target.token).expect(401);
    const { body } = await api().get(`${apiPrefix}/articles/${article.id}/comments`).expect(200);
    expect(body.map((entry: { auteurLabel: string }) => entry.auteurLabel)).toEqual(expect.arrayContaining(['Émilie A.', 'Admin']));
    const content = await api().get(`${apiPrefix}/content`).expect(200);
    const publicArticle = content.body.articles.find((entry: { id: string }) => entry.id === article.id);
    expect(publicArticle).toMatchObject({ auteurId: '', auteurLabel: 'Admin' });
    expect(publicArticle).not.toHaveProperty('auteurNom');
    await changeStatus('ACTIVE');
    expect((await profile(targetId)).body.publicName).toBe('Admin');
    expect((await own((await connect(targetId)).token).expect(200)).body.publicNameFormat).toBe('ADMIN');
  });

  it('compte les documents de la médiathèque et ignore leurs aperçus et les avatars', async () => {
    const overview = async () => (await api().get(`${apiPrefix}/admin/overview`)
      .auth(adminToken, { type: 'bearer' }).expect(200)).body.media;
    const makeMedia = (type: 'IMAGE' | 'PDF' | 'GPX', format: 'PNG' | 'PDF' | 'GPX', folder: string, previewOfId?: string) =>
      prisma.media.create({ data: { type, format, name: `${type} ${randomUUID()}`, path: `${folder}/${randomUUID()}.${format.toLowerCase()}`,
        sizeBytes: 100, previewOfId, ...(type === 'PDF' ? { originalName: 'document.pdf' } : {}) } });
    const count = await overview();
    await makeMedia('IMAGE', 'PNG', 'content');
    expect(await overview()).toBe(count + 1);
    const pdf = await makeMedia('PDF', 'PDF', 'content');
    expect(await overview()).toBe(count + 2);
    await makeMedia('IMAGE', 'PNG', 'content', pdf.id);
    await makeMedia('IMAGE', 'PNG', 'avatars');
    expect(await overview()).toBe(count + 2);
    const gpx = await makeMedia('GPX', 'GPX', 'trails');
    expect(await overview()).toBe(count + 3);
    await api().delete(`${apiPrefix}/admin/content/media/${gpx.id}`)
      .auth(adminToken, { type: 'bearer' }).expect(204);
    expect(await overview()).toBe(count + 2);
  });

  it('liste et révoque uniquement les sessions du compte', async () => {
    const userId = await makeUser('USER');
    const current = await connect(userId);
    const other = await connect(userId);
    const third = await connect(userId);
    const expired = await connect(userId);
    const yesterday = new Date(Date.now() - 86400000);
    await prisma.session.update({ where: { id: expired.session.id }, data: {
      createdAt: new Date(yesterday.getTime() - 3600000), expiresAt: yesterday,
    } });
    const list = () => api().get(`${apiPrefix}/auth/sessions`).auth(current.token, { type: 'bearer' });
    const revoke = (id: string) => api().delete(`${apiPrefix}/auth/sessions/${id}`).auth(current.token, { type: 'bearer' });
    const testRefresh = (value: string) => api().post(`${apiPrefix}/auth/refresh`).set('Cookie', `projetassos_refresh=${value}`);
    await api().get(`${apiPrefix}/auth/sessions`).expect(401);
    const entries = (await list().expect(200)).body;
    expect(entries).toHaveLength(3);
    expect(entries.find((entry: { current: boolean }) => entry.current).id).toBe(current.session.id);
    expect(Object.keys(entries[0]).sort()).toEqual(['createdAt', 'current', 'expiresAt', 'id']);
    const foreign = await connect(memberId);
    await revoke(foreign.session.id).expect(204);
    await testRefresh(foreign.refreshToken).expect(200);
    await revoke(expired.session.id).expect(204);
    await revoke(other.session.id).expect(204);
    await testRefresh(other.refreshToken).expect(401);
    await api().get(`${apiPrefix}/profiles/me`).auth(other.token, { type: 'bearer' }).expect(401);
    await revoke('others').expect(204);
    expect((await list().expect(200)).body).toEqual([expect.objectContaining({ id: current.session.id, current: true })]);
    await testRefresh(third.refreshToken).expect(401);
    const last = await connect(userId);
    await api().post(`${apiPrefix}/auth/logout-all`).auth(current.token, { type: 'bearer' })
      .expect(204).expect('Set-Cookie', /^projetassos_refresh=;/);
    await testRefresh(last.refreshToken).expect(401);
    await testRefresh(current.refreshToken).expect(401);
    await list().expect(401);
  });

  it('agrège les vues concurrentes et limite le rapport aux administrateurs et à la période', async () => {
    // Le classement garde les 10 articles les plus vus, ex æquo départagés par identifiant. Sur une base
    // jetable réutilisée, chaque exécution précédente laissait un article à 8 vues du jour : au-delà de dix,
    // l'article de ce test pouvait sortir du classement au hasard. Le test repart d'agrégats vides.
    await prisma.trafficDaily.deleteMany();
    const published = await makeArticle('Titre publié pour le classement', 'PUBLISHED');
    await prisma.articleVersion.create({ data: { articleId: published.id, kind: 'WORKING', title: 'Titre privé à exclure' } });
    const draft = await makeArticle('Brouillon exclu', 'DRAFT');
    const view = (page: string, fields: object = {}) => api().post(`${apiPrefix}/traffic/page-view`)
      .set('Origin', origin).send({ page, newVisit: false, consent: true, ...fields });
    const report = (days: string, token?: string) => {
      const result = api().get(`${apiPrefix}/admin/traffic?days=${days}`);
      return token ? result.auth(token, { type: 'bearer' }) : result;
    };
    await report('7').expect(401);
    await report('7', memberToken).expect(403);
    await report('8', adminToken).expect(400);
    await view('HOME', { consent: false }).expect(400);
    await view('ADMIN').expect(400);
    await view('HOME', { articleId: published.id }).expect(400);
    await view('ARTICLE').expect(400);
    await view('HOME').set('User-Agent', 'ExampleBot').expect(204);
    await view('HOME').set('Origin', 'https://example.test').expect(403);
    await view('ARTICLE', { articleId: draft.id, newVisit: true }).expect(204);
    const day = trafficDay();
    const earlier = trafficPeriodStart(day, 10);
    await traffic.record({ page: 'HOME', newVisit: true, consent: true }, earlier);
    const baseline = (await report('7', adminToken).expect(200)).body.totals;
    await Promise.all(Array.from({ length: 8 }, (_, index) =>
      view('ARTICLE', { articleId: published.id, newVisit: index === 0 }).expect(204)));
    await view('CONTACT', { newVisit: true }).expect(204);

    const { body } = await report('7', adminToken).expect(200);
    expect(body.totals).toEqual({ pageViews: baseline.pageViews + 9, visits: baseline.visits + 2 });
    expect(body.articles).toContainEqual({ id: published.id, title: 'Titre publié pour le classement', pageViews: 8 });
    expect(body.articles).not.toContainEqual(expect.objectContaining({ id: draft.id }));
    expect(body.series.at(-1)).toMatchObject({ day: day.toISOString().slice(0, 10) });
    expect(body.series).toHaveLength(7);
    const monthly = (await report('30', adminToken).expect(200)).body;
    expect(monthly.totals.pageViews).toBeGreaterThan(body.totals.pageViews);
    expect(monthly.series).toContainEqual(expect.objectContaining({ day: earlier.toISOString().slice(0, 10) }));
    await report('90', adminToken).expect(200);
    const indexes = await prisma.$queryRaw<{ indexdef: string }[]>`SELECT indexdef FROM pg_indexes WHERE tablename = 'traffic_daily'`;
    expect(indexes.map(row => row.indexdef)).toEqual(expect.arrayContaining([expect.stringContaining('(day, page, article_key)')]));
    await expect(prisma.trafficDaily.create({ data: {
      day, page: 'ARTICLE', articleKey: '', pageViews: 1, visits: 2,
    } })).rejects.toThrow();
  });

  it('calcule le jour civil parisien et purge les agrégats hors des 90 jours', async () => {
    expect(trafficDay(new Date('2026-08-01T22:30:00Z')).toISOString()).toBe('2026-08-02T00:00:00.000Z');
    expect(trafficDay(new Date('2026-11-01T22:30:00Z')).toISOString()).toBe('2026-11-01T00:00:00.000Z');
    const today = trafficDay();
    const expired = trafficPeriodStart(today, 91);
    const retained = trafficPeriodStart(today, 90);
    const count = (day: Date) => prisma.trafficDaily.count({ where: { day, page: 'ASSOCIATION' } });
    await traffic.record({ page: 'ASSOCIATION', newVisit: true, consent: true }, expired);
    await traffic.record({ page: 'ASSOCIATION', newVisit: true, consent: true }, retained);
    expect(await count(expired)).toBe(1);
    const retention = new AuthRetentionService(prisma);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      retention.onModuleInit();
      await vi.advanceTimersByTimeAsync(3_600_000);
    } finally {
      await retention.onModuleDestroy();
      vi.useRealTimers();
    }
    expect(await count(expired)).toBe(0);
    expect(await count(retained)).toBe(1);
  });
});
