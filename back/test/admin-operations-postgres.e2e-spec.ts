import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { TrafficService, trafficDay, trafficPeriodStart } from '../src/admin/traffic.js';
import { SessionService } from '../src/auth/session.service.js';
import { DataRetentionService } from '../src/data-retention.service.js';
import { RuntimeConfig } from '../src/config/runtime.module.js';
import { configureHttp } from '../src/http.js';
import { PrismaService } from '../src/prisma/prisma.module.js';

const isolatedUrl = process.env.PROJETASSOS_ADMIN_OPERATIONS_TEST_DATABASE_URL;
const origin = 'http://localhost:5173';
const apiPrefix = '/api/v1';

describe.skipIf(!isolatedUrl)('Opérations d’administration sur PostgreSQL isolé', () => {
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
    if (database.hostname !== '127.0.0.1' || database.pathname !== '/projetassos_admin_operations_test')
      throw new Error('Utiliser exclusivement la base locale jetable projetassos_admin_operations_test.');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(RuntimeConfig).useValue({
        databaseUrl: database, jwtSecret: randomBytes(32).toString('hex'),
        frontOrigin: origin, apiOrigin: 'http://localhost:3000', trustProxyIp: '127.0.0.1',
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
    // Même libellé public dans le détail de l'article et dans sa carte (calculée en SQL pour la liste).
    const detail = await api().get(`${apiPrefix}/content/articles/${article.slug}`).expect(200);
    expect(detail.body.article).toMatchObject({ auteurId: '', auteurLabel: 'Admin' });
    expect(detail.body.article).not.toHaveProperty('auteurNom');
    const cards = await api().get(`${apiPrefix}/content/articles?q=${encodeURIComponent('Article signé')}`).expect(200);
    const card = cards.body.articles.find((entry: { id: string }) => entry.id === article.id);
    expect(card).toMatchObject({ auteurId: '', auteurLabel: 'Admin' });
    expect(card).not.toHaveProperty('auteurNom');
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
    const retention = new DataRetentionService(prisma);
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

  describe('Pagination des listes de l’administration', () => {
    // La base jetable est réutilisée : chaque scénario isole ses lignes par un marqueur unique.
    const marker = () => randomUUID().replaceAll('-', '').slice(0, 12);
    const list = (path: string, token = adminToken) => api().get(`${apiPrefix}${path}`).auth(token, { type: 'bearer' });
    const ids = (rows: { id: string }[]) => rows.map(row => row.id);

    async function expectQueryValidation(path: string) {
      for (const query of ['page=0', 'page=-1', 'page=1.5', 'page=abc', 'page=1000001', 'limit=0', 'limit=15', 'limit=101',
        'limit=1000', 'inconnu=1']) {
        await list(`${path}?${query}`).expect(400);
      }
      await api().get(`${apiPrefix}${path}`).expect(401);
      await list(path, memberToken).expect(403);
    }

    it('comptes : filtres combinés avant pagination, tri stable, page ramenée dans les bornes', async () => {
      const tag = marker();
      const account = (lastName: string, firstName: string, role: 'ADMIN' | 'USER' = 'USER', status: 'ACTIVE' | 'SUSPENDED' = 'ACTIVE') =>
        prisma.user.create({ data: {
          email: `${randomUUID()}@example.test`, googleId: randomUUID(), role, status,
          profile: { create: { firstName, lastName } },
        } });
      const bruno = await account(`${tag}a`, 'Bruno');
      const anne = await account(`${tag}a`, 'Anne', 'ADMIN');
      const chloe = await account(`${tag}b`, 'Chloé', 'USER', 'SUSPENDED');
      const denis = await account(`${tag}c`, 'Denis');

      const all = (await list(`/users?q=${tag}`).expect(200)).body;
      expect(all).toMatchObject({ total: 4, page: 1, limit: 20, pages: 1, totals: { tous: await prisma.user.count() } });
      expect(ids(all.accounts)).toEqual([anne.id, bruno.id, chloe.id, denis.id]);
      expect(Object.keys(all.accounts[0])).not.toContain('passwordHash');
      const combined = (await list(`/users?q=${tag}&role=USER&status=ACTIVE`).expect(200)).body;
      expect(combined).toMatchObject({ total: 2, pages: 1 });
      expect(ids(combined.accounts)).toEqual([bruno.id, denis.id]);
      expect(ids((await list(`/users?q=bruno%20${tag.toUpperCase()}`).expect(200)).body.accounts)).toEqual([bruno.id]);
      expect(ids((await list(`/users?q=${tag}&status=SUSPENDED`).expect(200)).body.accounts)).toEqual([chloe.id]);
      // Les jokers SQL saisis sont cherchés littéralement.
      expect((await list(`/users?q=${tag}%25`).expect(200)).body.total).toBe(0);
      expect((await list(`/users?q=${tag}_`).expect(200)).body.total).toBe(0);

      // Homonymes complets : l'identifiant départage, sans doublon ni oubli d'une page à l'autre.
      const twins: string[] = [];
      for (let index = 0; index < 12; index += 1) twins.push((await account(`${tag}z`, 'Même')).id);
      const first = (await list(`/users?q=${tag}z&limit=10`).expect(200)).body;
      const second = (await list(`/users?q=${tag}z&limit=10&page=2`).expect(200)).body;
      expect(first).toMatchObject({ total: 12, page: 1, limit: 10, pages: 2 });
      expect(second).toMatchObject({ total: 12, page: 2, pages: 2 });
      expect(first.accounts).toHaveLength(10);
      expect([...ids(first.accounts), ...ids(second.accounts)]).toEqual([...twins].sort());
      const beyond = (await list(`/users?q=${tag}z&limit=10&page=9`).expect(200)).body;
      expect(beyond).toMatchObject({ page: 2, pages: 2 });
      expect(ids(beyond.accounts)).toEqual(ids(second.accounts));

      const empty = (await list(`/users?q=${randomUUID()}&page=3`).expect(200)).body;
      expect(empty).toMatchObject({ accounts: [], total: 0, page: 1, pages: 0, limit: 20 });
      expect((await list('/users?limit=100').expect(200)).body.accounts.length).toBeLessThanOrEqual(100);
      await list(`/users?q=${'x'.repeat(256)}`).expect(400);
      await list('/users?role=ROOT').expect(400);
      await expectQueryValidation('/users');
    });

    it('commentaires : statut, article et recherche filtrés en SQL, fil joint à chaque ligne', async () => {
      const tag = marker();
      const author = await prisma.user.create({ data: {
        email: `${randomUUID()}@example.test`, googleId: randomUUID(),
        profile: { create: { firstName: 'Auteur', lastName: tag } },
      } });
      const article = await makeArticle(`Article ${tag}`, 'PUBLISHED');
      const at = (minutes: number) => new Date(Date.UTC(2026, 0, 1, 12, minutes));
      const parent = await prisma.comment.create({ data: {
        articleId: article.id, userId: author.id, content: `Premier avis ${tag}`, createdAt: at(1),
      } });
      const reply = await prisma.comment.create({ data: {
        articleId: article.id, userId: memberId, parentId: parent.id, content: 'Réponse au premier avis', createdAt: at(2),
      } });
      const moderated = await prisma.comment.create({ data: {
        articleId: article.id, userId: author.id, status: 'DELETED_BY_ADMIN', createdAt: at(3),
        moderation: { create: { userId: adminId, reason: 'SPAM', content: 'Texte retiré' } },
      } });
      // Dossier expiré : l'auteur n'est plus affiché, la recherche par son nom ne doit plus le retrouver.
      const expired = await prisma.comment.create({ data: {
        articleId: article.id, userId: author.id, status: 'DELETED_BY_ADMIN', createdAt: at(4),
        moderation: { create: { userId: adminId, reason: 'SPAM', content: 'Ancien texte', createdAt: new Date(Date.now() - 200 * 86_400_000) } },
      } });
      const byAuthor = await prisma.comment.create({ data: {
        articleId: article.id, status: 'DELETED_BY_AUTHOR', createdAt: at(5),
      } });

      const all = (await list(`/admin/comments?article=${article.id}`).expect(200)).body;
      expect(all).toMatchObject({ total: 5, page: 1, limit: 20, pages: 1 });
      expect(ids(all.comments)).toEqual([byAuthor.id, expired.id, moderated.id, reply.id, parent.id]);
      expect(all.articles).toContainEqual({ id: article.id, titre: `Article ${tag}` });
      const counts = await prisma.comment.groupBy({ by: ['status'], _count: { _all: true } });
      const count = (status: string) => counts.find(row => row.status === status)?._count._all ?? 0;
      expect(all.totals).toEqual({
        tous: await prisma.comment.count(), visibles: count('PUBLISHED'),
        auteur: count('DELETED_BY_AUTHOR'), moderation: count('DELETED_BY_ADMIN'),
      });

      // Le parent seul sur sa page garde ses réponses, et la réponse son parent.
      const visible = (await list(`/admin/comments?article=${article.id}&status=PUBLISHED&limit=10`).expect(200)).body;
      expect(ids(visible.comments)).toEqual([reply.id, parent.id]);
      expect(ids(visible.comments[1].reponses)).toEqual([reply.id]);
      expect(visible.comments[0].parent).toMatchObject({ id: parent.id, contenu: `Premier avis ${tag}` });
      expect(ids((await list(`/admin/comments?article=${article.id}&status=DELETED_BY_ADMIN`).expect(200)).body.comments))
        .toEqual([expired.id, moderated.id]);

      const named = (await list(`/admin/comments?q=auteur%20${tag}`).expect(200)).body;
      expect(ids(named.comments)).toEqual([moderated.id, parent.id]);
      expect(ids((await list(`/admin/comments?q=PREMIER%20AVIS%20${tag}`).expect(200)).body.comments)).toEqual([parent.id]);
      expect((await list(`/admin/comments?q=${tag}&status=DELETED_BY_AUTHOR`).expect(200)).body.total).toBe(0);

      const paged = (await list(`/admin/comments?article=${article.id}&limit=10&page=4`).expect(200)).body;
      expect(paged).toMatchObject({ page: 1, pages: 1, total: 5 });
      await list('/admin/comments?status=HIDDEN').expect(400);
      await list('/admin/comments?article=abc').expect(400);
      await expectQueryValidation('/admin/comments');
    });

    it('commentaires : « Utilisateur supprimé » et « Commentaire supprimé » restent recherchables sans révéler l’auteur', async () => {
      const name = marker();
      const author = await prisma.user.create({ data: {
        email: `${randomUUID()}@example.test`, googleId: randomUUID(),
        profile: { create: { firstName: 'Masqué', lastName: name } },
      } });
      const article = await makeArticle(`Libellés ${marker()}`, 'PUBLISHED');
      const at = (minutes: number) => new Date(Date.UTC(2026, 0, 2, 12, minutes));
      // Compte supprimé : le commentaire est conservé sans auteur (un compte a toujours un profil).
      const anonymous = await prisma.comment.create({ data: { articleId: article.id, content: 'Texte conservé', createdAt: at(1) } });
      // Dossier de modération expiré : l'auteur est masqué derrière « Commentaire supprimé ».
      const hidden = await prisma.comment.create({ data: {
        articleId: article.id, userId: author.id, status: 'DELETED_BY_ADMIN', createdAt: at(3),
        moderation: { create: { userId: adminId, reason: 'SPAM', content: 'Ancien', createdAt: new Date(Date.now() - 200 * 86_400_000) } },
      } });
      const moderated = await prisma.comment.create({ data: {
        articleId: article.id, userId: author.id, status: 'DELETED_BY_ADMIN', createdAt: at(4),
        moderation: { create: { userId: adminId, reason: 'SPAM', content: 'Récent' } },
      } });
      const visible = await prisma.comment.create({ data: {
        articleId: article.id, userId: author.id, content: 'Avis publié', createdAt: at(5),
      } });
      const search = async (q: string) =>
        (await list(`/admin/comments?article=${article.id}&q=${encodeURIComponent(q)}`).expect(200)).body.comments as
          { id: string; auteurId: string | null; auteurLabel: string }[];

      expect(ids(await search('Utilisateur supprimé'))).toEqual([anonymous.id]);
      expect(ids(await search('UTILISATEUR'))).toEqual([anonymous.id]);
      const masked = await search('commentaire supprimé');
      expect(ids(masked)).toEqual([hidden.id]);
      expect(masked[0]).toMatchObject({ auteurId: null, auteurLabel: 'Commentaire supprimé', history: [], moderation: null });
      expect(JSON.stringify(masked)).not.toContain(name);
      expect(JSON.stringify(masked)).not.toContain(author.id);
      expect(ids(await search('supprimé'))).toEqual([hidden.id, anonymous.id]);
      // Le nom de l'auteur masqué ne retrouve que ses commentaires dont l'auteur est encore affiché.
      expect(ids(await search(`masqué ${name}`))).toEqual([visible.id, moderated.id]);
    });

    it('messages : filtre lu / non lu avant pagination, compteur léger et ordre stable', async () => {
      const at = new Date(Date.UTC(2000, 0, 1));
      const created: { id: string }[] = [];
      for (let index = 0; index < 3; index += 1) {
        created.push(await prisma.contactMessage.create({ data: {
          firstName: 'Léa', lastName: 'Test', email: 'lea@example.test', subject: `Sujet ${index}`,
          message: 'Message suffisamment long pour le test.', isRead: index === 0, createdAt: at,
        } }));
      }
      const [total, unread] = await Promise.all([
        prisma.contactMessage.count(), prisma.contactMessage.count({ where: { isRead: false } }),
      ]);
      const all = (await list('/admin/contact?limit=10').expect(200)).body;
      expect(all).toMatchObject({ total, page: 1, limit: 10, pages: Math.ceil(total / 10), totals: { tous: total, nonLus: unread } });
      expect((await list('/admin/contact?status=unread&limit=10').expect(200)).body.total).toBe(unread);
      expect((await list('/admin/contact?status=read&limit=10').expect(200)).body.total).toBe(total - unread);
      expect((await list('/admin/contact/unread').expect(200)).body).toEqual({ count: unread });

      const last = (await list('/admin/contact?limit=10&page=1000000').expect(200)).body;
      expect(last.page).toBe(Math.ceil(total / 10));
      // Parcours complet : ordre décroissant par date puis par identifiant, sans doublon ni oubli.
      const seen: { id: string; at: string }[] = [];
      for (let page = 1; page <= Math.ceil(total / 100); page += 1) {
        seen.push(...(await list(`/admin/contact?limit=100&page=${page}`).expect(200)).body.messages);
      }
      expect(seen).toHaveLength(total);
      expect(seen).toEqual([...seen].sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id)));
      expect(ids(seen).filter(id => ids(created).includes(id))).toEqual(ids(created).sort().reverse());

      await list('/admin/contact?status=archived').expect(400);
      await list('/admin/contact/unread', memberToken).expect(403);
      await expectQueryValidation('/admin/contact');
    });

    it('journal : total filtré, 20 entrées par défaut et ordre stable à horodatage égal', async () => {
      const tag = marker();
      const at = new Date();
      const entries: string[] = [];
      for (let index = 0; index < 23; index += 1) {
        entries.push((await prisma.activityLog.create({ data: {
          userId: adminId, action: 'UPDATE', target: 'COMMENT', description: `Entrée ${tag}`, createdAt: at,
        } })).id);
      }
      const expected = [...entries].sort().reverse();
      const first = (await list(`/admin/journal?element=${tag}`).expect(200)).body;
      expect(first).toMatchObject({ total: 23, page: 1, limit: 20, pages: 2 });
      expect(first).not.toHaveProperty('hasNext');
      expect(ids(first.entries)).toEqual(expected.slice(0, 20));
      const second = (await list(`/admin/journal?element=${tag}&page=2`).expect(200)).body;
      expect(ids(second.entries)).toEqual(expected.slice(20));
      const pages: string[] = [];
      for (let page = 1; page <= 3; page += 1) {
        pages.push(...ids((await list(`/admin/journal?element=${tag}&limit=10&page=${page}`).expect(200)).body.entries));
      }
      expect(pages).toEqual(expected);
      expect((await list(`/admin/journal?element=${tag}&action=DELETE`).expect(200)).body)
        .toMatchObject({ entries: [], total: 0, pages: 0, page: 1 });
      expect((await list(`/admin/journal?element=${tag}&limit=50&page=7`).expect(200)).body).toMatchObject({ page: 1, pages: 1 });
      expect((await list(`/admin/journal?element=${tag}&actor=${adminId}&target=COMMENT&limit=100`).expect(200)).body.total).toBe(23);
      await expectQueryValidation('/admin/journal');
    });
    it('journal : total et entrées issus du même instantané pendant des écritures concurrentes', async () => {
      const tag = marker();
      const writes = (async () => {
        for (let index = 0; index < 40; index += 1) {
          await prisma.activityLog.create({ data: { userId: adminId, action: 'UPDATE', target: 'COMMENT', description: `Flux ${tag}` } });
        }
      })();
      let previous = 0;
      for (let read = 0; read < 15; read += 1) {
        const body = (await list(`/admin/journal?element=${tag}&limit=100`).expect(200)).body;
        // Un total lu hors de l'instantané des lignes ferait diverger ces deux valeurs.
        expect(body.entries).toHaveLength(Math.min(body.total, 100));
        expect(body.totals.tous).toBeGreaterThanOrEqual(body.total);
        expect(body.total).toBeGreaterThanOrEqual(previous);
        previous = body.total;
      }
      await writes;
      expect((await list(`/admin/journal?element=${tag}`).expect(200)).body.total).toBe(40);
    });
  });

  describe('Suppressions groupées du journal', () => {
    // La base jetable est réutilisée : les scénarios filtrés isolent leurs entrées par un marqueur.
    // Le quota des routes sensibles (30 requêtes par minute et par adresse, vérifié par la suite des comptes)
    // est propre à chaque adresse : chaque scénario a la sienne et teste les refus métier, non la limite de débit.
    let client = '';
    let clients = 0;
    beforeEach(() => { client = `198.51.100.${clients += 1}`; });
    const marker = () => randomUUID().replaceAll('-', '').slice(0, 12);
    const remove = (path: string, body: object, token = adminToken) =>
      api().delete(`${apiPrefix}${path}`).set('X-Forwarded-For', client).auth(token, { type: 'bearer' }).send(body);
    const journal = (path: string) => api().get(`${apiPrefix}/admin/journal${path}`).auth(adminToken, { type: 'bearer' });
    const business = async () => ({
      users: await prisma.user.count(), articles: await prisma.article.count(), comments: await prisma.comment.count(),
      messages: await prisma.contactMessage.count(), media: await prisma.media.count(), categories: await prisma.category.count(),
    });
    const log = (description: string, action: 'UPDATE' | 'DELETE' = 'UPDATE') =>
      prisma.activityLog.create({ data: { userId: adminId, action, target: 'COMMENT', description } });
    const traces = (since: Date) => prisma.activityLog.findMany({
      where: { target: 'ACTIVITY_LOG', action: 'DELETE', targetId: null, createdAt: { gte: since } }, orderBy: { createdAt: 'asc' },
    });

    it('supprime les entrées filtrées sur toutes les pages, conserve les autres et trace une seule fois', async () => {
      const tag = marker();
      const other = marker();
      for (let index = 0; index < 25; index += 1) await log(`Groupe ${tag}`);
      for (let index = 0; index < 3; index += 1) await log(`Groupe ${tag}`, 'DELETE');
      for (let index = 0; index < 2; index += 1) await log(`Autre ${other}`);
      const filters = `element=${tag}&action=UPDATE`;
      expect((await journal(`?${filters}&limit=10`).expect(200)).body).toMatchObject({ total: 25, pages: 3 });
      const before = await business();
      const total = await prisma.activityLog.count();
      const start = new Date();

      // Refus : mot de confirmation absent ou erroné, aucun filtre, rôle ou session insuffisants.
      await remove(`/admin/journal?${filters}`, {}).expect(400);
      await remove(`/admin/journal?${filters}`, { confirmation: 'VIDER' }).expect(400);
      await remove(`/admin/journal?${filters}`, { confirmation: 'supprimer' }).expect(400);
      await remove('/admin/journal', { confirmation: 'SUPPRIMER' }).expect(400);
      await remove('/admin/journal?element=%20%20', { confirmation: 'SUPPRIMER' }).expect(400);
      await remove(`/admin/journal?${filters}&from=2026-02-01T00:00:00.000Z&before=2026-01-01T00:00:00.000Z`, { confirmation: 'SUPPRIMER' }).expect(400);
      await remove(`/admin/journal?${filters}`, { confirmation: 'SUPPRIMER' }, memberToken).expect(403);
      await api().delete(`${apiPrefix}/admin/journal?${filters}`).send({ confirmation: 'SUPPRIMER' }).expect(401);
      expect(await prisma.activityLog.count()).toBe(total);

      expect((await remove(`/admin/journal?${filters}`, { confirmation: 'SUPPRIMER' }).expect(200)).body).toEqual({ deleted: 25 });
      expect(await prisma.activityLog.count()).toBe(total - 25 + 1);
      expect((await journal(`?element=${tag}`).expect(200)).body.total).toBe(3);
      expect((await journal(`?element=${other}`).expect(200)).body.total).toBe(2);
      const [trace, ...extra] = await traces(start);
      expect(extra).toEqual([]);
      expect(trace).toMatchObject({
        userId: adminId,
        description: 'Suppression groupée de 25 entrées du journal (action : Modification, recherche sur l’élément concerné).',
      });
      // Le texte recherché n'est pas recopié dans la trace.
      expect(trace.description).not.toContain(tag);
      // La pagination se recalcule : l'ancienne page 3 est ramenée sur une liste vide.
      expect((await journal(`?${filters}&limit=10&page=3`).expect(200)).body).toMatchObject({ entries: [], total: 0, page: 1, pages: 0 });
      expect(await business()).toEqual(before);

      // Aucun résultat : rien n'est supprimé, la tentative reste tracée avec le nombre réel.
      expect((await remove(`/admin/journal?${filters}`, { confirmation: 'SUPPRIMER' }).expect(200)).body).toEqual({ deleted: 0 });
      expect((await traces(start)).map(row => row.description)).toEqual([
        trace.description, 'Suppression groupée de 0 entrée du journal (action : Modification, recherche sur l’élément concerné).',
      ]);
      // Filtre sur l'auteur : son nom n'est pas recopié.
      const tagged = marker();
      await log(`Auteur ${tagged}`);
      expect((await remove(`/admin/journal?actor=${adminId}&element=${tagged}`, { confirmation: 'SUPPRIMER' }).expect(200)).body)
        .toEqual({ deleted: 1 });
      expect((await traces(start)).at(-1)?.description).toBe('Suppression groupée de 1 entrée du journal (auteur choisi, recherche sur l’élément concerné).');
    });

    // Dernier scénario du fichier : il vide le journal de la base jetable.
    it('vide le journal : seule subsiste la trace, avec le nombre réel, sans toucher aux données métier', async () => {
      await log(`Avant purge ${marker()}`);
      const before = await business();
      const total = await prisma.activityLog.count();
      await remove('/admin/journal/all', {}).expect(400);
      await remove('/admin/journal/all', { confirmation: 'SUPPRIMER' }).expect(400);
      await remove('/admin/journal/all', { confirmation: 'VIDER' }, memberToken).expect(403);
      expect(await prisma.activityLog.count()).toBe(total);

      expect((await remove('/admin/journal/all', { confirmation: 'VIDER' }).expect(200)).body).toEqual({ deleted: total });
      const [trace, ...extra] = await prisma.activityLog.findMany();
      expect(extra).toEqual([]);
      expect(trace).toMatchObject({
        userId: adminId, action: 'DELETE', target: 'ACTIVITY_LOG', targetId: null,
        description: `Journal vidé : ${total} entrées supprimées.`,
      });
      expect((await journal('').expect(200)).body).toMatchObject({ total: 1, page: 1, pages: 1, totals: { tous: 1 } });
      expect(await business()).toEqual(before);

      // Journal ne contenant que la trace précédente : elle est supprimée et remplacée.
      expect((await remove('/admin/journal/all', { confirmation: 'VIDER' }).expect(200)).body).toEqual({ deleted: 1 });
      expect(await prisma.activityLog.findMany()).toMatchObject([{ description: 'Journal vidé : 1 entrée supprimée.' }]);
    });
  });
});
