import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { hashPassword } from '../src/auth/auth.service.js';
import { DataRetentionService } from '../src/data-retention.service.js';
import { SessionService } from '../src/auth/session.service.js';
import { RuntimeConfig } from '../src/config/runtime.module.js';
import { configureHttp } from '../src/http.js';
import { PrismaService } from '../src/prisma/prisma.module.js';
import { testRuntimeConfig } from './support/runtime-config.js';

const isolatedUrl = process.env.PROJETASSOS_NOTIFICATIONS_TEST_DATABASE_URL;
const apiPrefix = '/api/v1';
const notifications = `${apiPrefix}/me/notifications`;
const bearer = { type: 'bearer' as const };
// Mot de passe de recette généré à chaque exécution : aucune valeur figée dans le dépôt.
const password = randomBytes(24).toString('base64url');

type Notification = { id: string; userId: string; type: string; titre: string; texte: string; lue: boolean; link?: string };
type NotificationType = 'REPLY' | 'ACCOUNT' | 'MODERATION' | 'INTERACTION';

describe.skipIf(!isolatedUrl)('Notifications sur PostgreSQL isolé', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let sessions: SessionService;
  let admin: { id: string; access: string };

  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    const database = new URL(isolatedUrl!);
    if (database.hostname !== '127.0.0.1' || database.pathname !== '/projetassos_notifications_test')
      throw new Error('Utiliser exclusivement la base locale jetable projetassos_notifications_test.');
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
    admin = await member('ADMIN');
  });

  afterAll(async () => { await app?.close(); });

  /** Compte actif avec profil et session ouverte ; un mot de passe local seulement si demandé. */
  async function member(role: 'ADMIN' | 'USER' = 'USER', withPassword = false) {
    const user = await prisma.user.create({ data: {
      email: `${randomUUID()}@example.test`, role,
      ...(withPassword ? { passwordHash: await hashPassword(password) } : { googleId: randomUUID() }),
      profile: { create: { firstName: 'Noémie', lastName: 'Alerte' } },
    } });
    return { id: user.id, access: await access(user.id) };
  }

  async function access(userId: string) {
    const issued = await prisma.$transaction(tx => sessions.create(tx, userId));
    return (await sessions.access(userId, issued.session.id)).accessToken;
  }

  function publishedArticle(title = 'Sortie commentée') {
    return prisma.article.create({ data: {
      slug: `notification-${randomUUID()}`, status: 'PUBLISHED', publishedAt: new Date(),
      versions: { create: { kind: 'PUBLISHED', title, authorNameFormat: 'ADMIN' } },
    } });
  }

  function notify(userId: string, type: NotificationType, fields: { articleId?: string; commentId?: string; createdAt?: Date } = {}) {
    return prisma.notification.create({ data: { userId, type, title: `Titre ${type}`, message: `Message ${type}`, ...fields } });
  }

  const list = async (token: string) =>
    (await api().get(notifications).auth(token, bearer).expect(200)).body as Notification[];
  const unread = async (token: string) => (await list(token)).filter(item => !item.lue).length;
  const comment = (token: string, articleId: string, contenu: string, parentId?: string) =>
    api().post(`${apiPrefix}/articles/${articleId}/comments`).auth(token, bearer).send({ contenu, parentId });
  const stored = (userId: string) => prisma.notification.findMany({ where: { userId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });

  describe('API du compte connecté', () => {
    it('refuse toute opération sans authentification', async () => {
      const someId = randomUUID();
      await api().get(notifications).expect(401);
      await api().patch(`${notifications}/read`).expect(401);
      await api().patch(`${notifications}/${someId}/read`).expect(401);
      await api().delete(notifications).expect(401);
      await api().delete(`${notifications}/${someId}`).expect(401);
    });

    it('liste uniquement ses notifications, de la plus récente à la plus ancienne, avec les types présentés', async () => {
      const owner = await member();
      const other = await member();
      const base = Date.now() - 60_000;
      const oldest = await notify(owner.id, 'ACCOUNT', { createdAt: new Date(base) });
      const moderation = await notify(owner.id, 'MODERATION', { createdAt: new Date(base + 1_000) });
      // Deux notifications au même instant : le contrat départage par identifiant décroissant.
      const sameInstant = new Date(base + 2_000);
      const tied = [await notify(owner.id, 'REPLY', { createdAt: sameInstant }), await notify(owner.id, 'INTERACTION', { createdAt: sameInstant })]
        .sort((a, b) => b.id.localeCompare(a.id));
      const foreign = await notify(other.id, 'ACCOUNT');

      const body = await list(owner.access);
      expect(body.map(item => item.id)).toEqual([...tied.map(item => item.id), moderation.id, oldest.id]);
      expect(body.map(item => item.id)).not.toContain(foreign.id);
      expect(body.every(item => item.userId === owner.id && item.lue === false)).toBe(true);
      const types = Object.fromEntries(body.map(item => [item.id, item.type]));
      expect(types[oldest.id]).toBe('compte');
      expect(types[moderation.id]).toBe('moderation');
      // REPLY et INTERACTION sont tous deux présentés comme des interactions.
      expect(tied.map(item => types[item.id])).toEqual(['interaction', 'interaction']);
      expect(body.find(item => item.id === oldest.id)).toMatchObject({ titre: 'Titre ACCOUNT', texte: 'Message ACCOUNT' });
      expect((await list(other.access)).map(item => item.id)).toEqual([foreign.id]);
    });

    it('marque une notification ou toutes comme lues, de façon idempotente et sans toucher aux autres comptes', async () => {
      const owner = await member();
      const other = await member();
      const [first, second, third] = [await notify(owner.id, 'ACCOUNT'), await notify(owner.id, 'REPLY'), await notify(owner.id, 'MODERATION')];
      const foreign = await notify(other.id, 'ACCOUNT');
      expect(await unread(owner.access)).toBe(3);

      await api().patch(`${notifications}/${first.id}/read`).auth(owner.access, bearer).expect(204);
      expect(await unread(owner.access)).toBe(2);
      // Relire une notification déjà lue reste un succès et ne change rien.
      await api().patch(`${notifications}/${first.id}/read`).auth(owner.access, bearer).expect(204);
      expect(await unread(owner.access)).toBe(2);

      // La notification d'un autre compte est introuvable pour ce compte : même réponse qu'un identifiant inconnu.
      await api().patch(`${notifications}/${foreign.id}/read`).auth(owner.access, bearer).expect(404);
      await api().patch(`${notifications}/${randomUUID()}/read`).auth(owner.access, bearer).expect(404);
      await api().patch(`${notifications}/pas-un-uuid/read`).auth(owner.access, bearer).expect(400);
      expect(await prisma.notification.findUniqueOrThrow({ where: { id: foreign.id } })).toMatchObject({ isRead: false });

      await api().patch(`${notifications}/read`).auth(owner.access, bearer).expect(204);
      expect(await unread(owner.access)).toBe(0);
      await api().patch(`${notifications}/read`).auth(owner.access, bearer).expect(204);
      expect((await stored(owner.id)).map(item => item.id).sort()).toEqual([first.id, second.id, third.id].sort());
      expect(await unread(other.access)).toBe(1);
    });

    it('supprime une notification ou toutes et refuse celles d’un autre compte', async () => {
      const owner = await member();
      const other = await member();
      const [kept, removed] = [await notify(owner.id, 'ACCOUNT'), await notify(owner.id, 'REPLY')];
      const foreign = await notify(other.id, 'MODERATION');

      await api().delete(`${notifications}/${foreign.id}`).auth(owner.access, bearer).expect(404);
      expect(await prisma.notification.count({ where: { id: foreign.id } })).toBe(1);

      await api().delete(`${notifications}/${removed.id}`).auth(owner.access, bearer).expect(204);
      // Une seconde suppression ne trouve plus la notification : le contrat répond 404.
      await api().delete(`${notifications}/${removed.id}`).auth(owner.access, bearer).expect(404);
      expect((await list(owner.access)).map(item => item.id)).toEqual([kept.id]);

      await api().delete(notifications).auth(owner.access, bearer).expect(204);
      expect(await list(owner.access)).toEqual([]);
      // Vider une liste déjà vide reste un succès.
      await api().delete(notifications).auth(owner.access, bearer).expect(204);
      expect((await list(other.access)).map(item => item.id)).toEqual([foreign.id]);
    });
  });

  describe('Création par les commentaires et la modération', () => {
    it('notifie une seule fois l’auteur d’un commentaire racine publié quand un autre membre lui répond', async () => {
      const article = await publishedArticle();
      const author = await member();
      const replier = await member();
      const root = (await comment(author.access, article.id, 'Belle sortie.').expect(201)).body;
      expect(await stored(author.id)).toHaveLength(0);

      const reply = (await comment(replier.access, article.id, 'Merci pour le récit.', root.id).expect(201)).body;
      const [notification] = await stored(author.id);
      expect(await stored(author.id)).toHaveLength(1);
      expect(notification).toMatchObject({
        type: 'REPLY', articleId: article.id, commentId: reply.id, isRead: false, title: 'Réponse à votre commentaire',
      });
      expect((await list(author.access))[0].link).toBe(`/actualites/${article.slug}#commentaire-${reply.id}`);

      // Sans notification : réponse de l'auteur à lui-même, commentaire racine d'un autre membre,
      // réponse refusée à une réponse (un fil n'a qu'un niveau).
      await comment(author.access, article.id, 'Je complète.', root.id).expect(201);
      await comment(replier.access, article.id, 'Autre remarque.').expect(201);
      await comment(author.access, article.id, 'Réponse imbriquée.', reply.id).expect(400);
      expect(await stored(author.id)).toHaveLength(1);
      expect(await stored(replier.id)).toHaveLength(0);
    });

    it('ne notifie pas l’auteur d’un commentaire retiré qui reçoit une réponse', async () => {
      const article = await publishedArticle();
      const author = await member();
      const root = (await comment(author.access, article.id, 'Commentaire à retirer.').expect(201)).body;
      await api().post(`${apiPrefix}/admin/comments/${root.id}/moderation`).auth(admin.access, bearer)
        .send({ motif: 'OFF_TOPIC' }).expect(204);
      const before = await stored(author.id);
      expect(before.map(item => item.title)).toEqual(['Commentaire retiré']);

      const replier = await member();
      await comment(replier.access, article.id, 'Réponse tardive.', root.id).expect(201);
      expect(await stored(author.id)).toHaveLength(1);
    });

    it('notifie la modification et le retrait par l’administration, avec leur trace au journal', async () => {
      const article = await publishedArticle();
      const author = await member();
      const root = (await comment(author.access, article.id, 'Texte initial.').expect(201)).body;
      const edit = (contenu: string, id = root.id) =>
        api().patch(`${apiPrefix}/admin/comments/${id}`).auth(admin.access, bearer).send({ contenu });

      await edit('Texte corrigé par l’administration.').expect(204);
      // Même contenu : aucune modification réelle, donc ni notification ni nouvelle trace.
      await edit('Texte corrigé par l’administration.').expect(204);
      const edited = await stored(author.id);
      expect(edited).toHaveLength(1);
      expect(edited[0]).toMatchObject({ type: 'MODERATION', title: 'Commentaire modifié', articleId: article.id, commentId: root.id });
      expect((await list(author.access))[0].link).toBe(`/actualites/${article.slug}#commentaire-${root.id}`);

      // L'administrateur qui modifie son propre commentaire ne se notifie pas lui-même.
      const own = (await comment(admin.access, article.id, 'Commentaire de l’administration.').expect(201)).body;
      await edit('Commentaire de l’administration, corrigé.', own.id).expect(204);
      expect(await stored(admin.id)).toHaveLength(0);

      await api().post(`${apiPrefix}/admin/comments/${root.id}/moderation`).auth(admin.access, bearer)
        .send({ motif: 'SPAM' }).expect(204);
      const all = await stored(author.id);
      expect(all.map(item => item.title)).toEqual(['Commentaire modifié', 'Commentaire retiré']);
      // Le retrait ne pointe pas vers le commentaire, qui n'est plus publié ; le lien de la modification perd son ancre.
      expect(all[1]).toMatchObject({ type: 'MODERATION', articleId: article.id, commentId: null });
      expect((await list(author.access)).map(item => item.link)).toEqual([`/actualites/${article.slug}`, `/actualites/${article.slug}`]);
      expect(await prisma.activityLog.findMany({
        where: { target: 'COMMENT', targetId: root.id }, orderBy: { createdAt: 'asc' }, select: { action: true },
      })).toEqual([{ action: 'UPDATE' }, { action: 'DELETE' }]);
    });
  });

  describe('Changements importants du compte', () => {
    const users = `${apiPrefix}/users`;
    const accountMessages = async (userId: string) =>
      (await stored(userId)).filter(item => item.type === 'ACCOUNT').map(item => item.message);

    it('notifie suspension, réactivation et changement de rôle une seule fois, chacun tracé au journal', async () => {
      const target = await member();
      const status = (value: 'ACTIVE' | 'SUSPENDED') =>
        api().patch(`${users}/${target.id}/status`).auth(admin.access, bearer).send({ status: value });
      const role = (currentRole: string, next: string) =>
        api().patch(`${users}/${target.id}/role`).auth(admin.access, bearer).send({ currentRole, role: next, confirmed: true });

      await status('SUSPENDED').expect(204);
      await status('SUSPENDED').expect(204);
      await status('ACTIVE').expect(204);
      // Rôle courant obsolète : conflit, sans notification ni trace.
      await role('ADMIN', 'USER').expect(409);
      await role('USER', 'USER').expect(204);
      await role('USER', 'ADMIN').expect(204);

      expect(await accountMessages(target.id)).toEqual([
        'Compte suspendu.',
        'Compte réactivé.',
        'Votre rôle a été modifié. Reconnectez-vous pour accéder à votre compte.',
      ]);
      expect((await prisma.activityLog.findMany({
        where: { target: 'ACCOUNT', targetId: target.id }, orderBy: { createdAt: 'asc' }, select: { action: true },
      })).map(entry => entry.action)).toEqual(['SUSPEND', 'REACTIVATE', 'CHANGE_ROLE']);
      // Les sessions sont révoquées : le compte se reconnecte pour lire ses notifications.
      await api().get(notifications).auth(target.access, bearer).expect(401);
      expect((await list(await access(target.id))).map(item => item.type)).toEqual(['compte', 'compte', 'compte']);
    });

    it('notifie le changement de mot de passe, mais pas une tentative refusée', async () => {
      const owner = await member('USER', true);
      const change = (currentPassword: string) => api().post(`${apiPrefix}/auth/password/change`).auth(owner.access, bearer)
        .send({ currentPassword, password: `${password} modifié`, passwordConfirmation: `${password} modifié` });
      await change('Mauvais mot de passe 2026').expect(401);
      expect(await accountMessages(owner.id)).toEqual([]);
      await change(password).expect(204);
      expect(await stored(owner.id)).toMatchObject([{ type: 'ACCOUNT', title: 'Sécurité du compte', message: 'Votre mot de passe a été modifié.' }]);
    });
  });

  describe('Liens vers les contenus', () => {
    it('ne propose un lien que vers un article publié, et une ancre que vers un commentaire publié', async () => {
      const owner = await member();
      const writer = await member();
      const article = await publishedArticle();
      const make = async (status: 'PUBLISHED' | 'DELETED_BY_AUTHOR' | 'DELETED_BY_ADMIN') => prisma.comment.create({ data: {
        articleId: article.id, userId: status === 'DELETED_BY_AUTHOR' ? null : writer.id,
        content: status === 'PUBLISHED' ? 'Visible' : null, status,
      } });
      const published = await make('PUBLISHED');
      const byAuthor = await make('DELETED_BY_AUTHOR');
      const byAdmin = await make('DELETED_BY_ADMIN');
      const erased = await make('PUBLISHED');
      const draft = await prisma.article.create({ data: {
        slug: `brouillon-${randomUUID()}`, status: 'DRAFT', versions: { create: { kind: 'WORKING', title: 'Brouillon' } },
      } });
      const removedArticle = await publishedArticle('Article supprimé définitivement');

      const links = {
        published: await notify(owner.id, 'REPLY', { articleId: article.id, commentId: published.id }),
        byAuthor: await notify(owner.id, 'REPLY', { articleId: article.id, commentId: byAuthor.id }),
        byAdmin: await notify(owner.id, 'MODERATION', { articleId: article.id, commentId: byAdmin.id }),
        erased: await notify(owner.id, 'REPLY', { articleId: article.id, commentId: erased.id }),
        draft: await notify(owner.id, 'REPLY', { articleId: draft.id }),
        removedArticle: await notify(owner.id, 'REPLY', { articleId: removedArticle.id }),
        account: await notify(owner.id, 'ACCOUNT'),
      };
      // Suppressions définitives : les clés étrangères passent à NULL, la notification est conservée.
      await prisma.comment.delete({ where: { id: erased.id } });
      await prisma.article.delete({ where: { id: removedArticle.id } });
      expect(await prisma.notification.findUniqueOrThrow({ where: { id: links.erased.id } })).toMatchObject({ commentId: null });
      expect(await prisma.notification.findUniqueOrThrow({ where: { id: links.removedArticle.id } })).toMatchObject({ articleId: null });

      const byId = new Map((await list(owner.access)).map(item => [item.id, item.link]));
      const page = `/actualites/${article.slug}`;
      expect(byId.get(links.published.id)).toBe(`${page}#commentaire-${published.id}`);
      expect(byId.get(links.byAuthor.id)).toBe(page);
      expect(byId.get(links.byAdmin.id)).toBe(page);
      expect(byId.get(links.erased.id)).toBe(page);
      expect(byId.get(links.draft.id)).toBeUndefined();
      expect(byId.get(links.removedArticle.id)).toBeUndefined();
      expect(byId.get(links.account.id)).toBeUndefined();

      // Un article retiré de la publication perd son lien sans que la notification disparaisse.
      await prisma.article.update({ where: { id: article.id }, data: { status: 'TRASHED' } });
      const afterTrash = await list(owner.access);
      expect(afterTrash).toHaveLength(7);
      expect(afterTrash.every(item => item.link === undefined)).toBe(true);
    });
  });

  describe('Conservation d’un an', () => {
    it('masque puis purge les notifications d’un an ou plus, y compris à la limite exacte, sans autre effet', async () => {
      const owner = await member();
      const neighbour = await member();
      // Les dates sont calculées par l'horloge PostgreSQL, celle qu'utilisent la liste et la purge.
      const insert = (userId: string, age: string, margin = '0') => prisma.$queryRaw<{ id: string }[]>`
        INSERT INTO notifications (user_id, type, title, message, created_at)
        VALUES (${userId}::uuid, 'ACCOUNT', 'Ancienne', ${age}, now() - ${age}::interval + ${margin}::interval)
        RETURNING id`.then(([row]) => row.id);
      const twoYears = await insert(owner.id, '2 years');
      // Exactement un an au moment de l'insertion : déjà hors délai quand la liste ou la purge s'exécutent.
      const limit = await insert(owner.id, '1 year');
      const almost = await insert(owner.id, '1 year', '1 hour');
      const recent = await notify(owner.id, 'REPLY');
      const unrelated = await notify(neighbour.id, 'ACCOUNT');

      const visible = (await list(owner.access)).map(item => item.id);
      expect(visible).toEqual(expect.arrayContaining([almost, recent.id]));
      expect(visible).not.toContain(limit);
      expect(visible).not.toContain(twoYears);

      const before = await businessCounts();
      const retention = app.get(DataRetentionService);
      await retention['purge']();
      const remaining = async () => (await stored(owner.id)).map(item => item.id).sort();
      expect(await remaining()).toEqual([almost, recent.id].sort());
      expect(await prisma.notification.count({ where: { id: unrelated.id } })).toBe(1);
      // Une seconde purge ne change plus rien.
      await retention['purge']();
      expect(await remaining()).toEqual([almost, recent.id].sort());
      expect(await businessCounts()).toEqual(before);
    });
  });

  /** Données métier qu'aucune purge de notifications ne doit toucher. */
  async function businessCounts() {
    return {
      users: await prisma.user.count(),
      articles: await prisma.article.count(),
      comments: await prisma.comment.count(),
      journal: await prisma.activityLog.count(),
    };
  }
});
