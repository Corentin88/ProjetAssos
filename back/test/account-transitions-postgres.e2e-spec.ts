import { randomBytes, randomUUID } from 'node:crypto';
import { ServiceUnavailableException, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LoginTicket, OAuth2Client } from 'google-auth-library';
import request, { type Response } from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AccountLinksService } from '../src/auth/account-links.service.js';
import { SessionService } from '../src/auth/session.service.js';
import { RuntimeConfig } from '../src/config/runtime.module.js';
import { configureHttp } from '../src/http.js';
import { PrismaService } from '../src/prisma/prisma.module.js';
import { testRuntimeConfig } from './support/runtime-config.js';

const isolatedUrl = process.env.PROJETASSOS_ACCOUNT_TRANSITIONS_TEST_DATABASE_URL;
const auth = '/api/v1/auth';
const users = '/api/v1/users';
const profile = '/api/v1/profiles/me';
const frontOrigin = 'http://localhost:5173';
const apiOrigin = 'http://localhost:3000';
// Mot de passe de recette généré à chaque exécution : aucune valeur figée dans le dépôt.
const password = randomBytes(24).toString('base64url');
const trustProxyIp = '127.0.0.1';
const mailbox = () => `${randomUUID()}@example.test`;
type Session = { access: string; cookie: string };

describe.skipIf(!isolatedUrl)('Inscription et transitions de comptes sur PostgreSQL isolé', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let sessions: SessionService;
  let admin: Session;
  let adminId: string;
  const mail = { assertConfigured: vi.fn(), send: vi.fn<(email: string, purpose: string, token: string, context?: object) => Promise<void>>() };
  const api = () => request(app.getHttpServer());
  const bearer = { type: 'bearer' as const };

  beforeAll(async () => {
    const databaseUrl = new URL(isolatedUrl!);
    if (databaseUrl.hostname !== '127.0.0.1' || databaseUrl.pathname !== '/projetassos_account_transitions_test')
      throw new Error('Cette suite exige la base locale jetable projetassos_account_transitions_test.');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(RuntimeConfig).useValue(testRuntimeConfig({
        databaseUrl, jwtSecret: randomBytes(32).toString('hex'), frontOrigin, apiOrigin, trustProxyIp,
        googleClientId: 'client-test', googleClientSecret: 'fictif', googleRedirectUri: `${apiOrigin}${auth}/google/callback`,
      }))
      .overrideProvider(AccountLinksService).useValue(mail).compile();
    app = module.createNestApplication({ logger: false });
    configureHttp(app);
    await app.init();
    prisma = app.get(PrismaService);
    sessions = app.get(SessionService);
    adminId = (await makeUser('ADMIN')).id;
    // Base jetable réutilisée entre exécutions : les admins actifs restants fausseraient le scénario du dernier admin.
    await prisma.user.updateMany({
      where: { role: 'ADMIN', status: 'ACTIVE', id: { not: adminId } },
      data: { status: 'SUSPENDED' },
    });
    admin = await session(adminId);
  });
  afterAll(async () => { await app?.close(); });

  function makeUser(role: 'USER' | 'ADMIN', status: 'ACTIVE' | 'SUSPENDED' = 'ACTIVE', pending = false) {
    return prisma.user.create({ data: {
      email: mailbox(), role, status,
      googleId: pending ? null : randomUUID(), passwordSetupPending: pending,
      profile: { create: { firstName: 'Camille', lastName: 'Recette' } },
    } });
  }

  async function session(userId: string) {
    const issued = await prisma.$transaction(tx => sessions.create(tx, userId));
    const access = (await sessions.access(userId, issued.session.id)).accessToken;
    return { access, cookie: `projetassos_refresh=${issued.refreshToken}`, id: issued.session.id };
  }

  function fromResponse(response: Response): Session {
    return { access: response.body.accessToken, cookie: refreshCookie(response) };
  }

  function refreshCookie(response: Response) {
    const cookies = response.get('Set-Cookie');
    const refresh = [cookies].flat().find(value => value?.startsWith('projetassos_refresh='));
    expect(refresh).toBeDefined();
    return refresh!.split(';')[0];
  }

  const get = (path: string, session: Session) => api().get(path).auth(session.access, bearer);
  const refresh = (session: Session) => api().post(`${auth}/refresh`).set('X-Forwarded-For', '192.0.2.61').set('Cookie', session.cookie);
  const changeRole = (by: Session, id: string, currentRole: 'USER' | 'ADMIN', role: 'USER' | 'ADMIN') =>
    api().patch(`${users}/${id}/role`).auth(by.access, bearer).send({ currentRole, role, confirmed: true });
  const changeStatus = (by: Session, id: string, status: 'ACTIVE' | 'SUSPENDED') =>
    api().patch(`${users}/${id}/status`).auth(by.access, bearer).send({ status });
  const remove = (by: Session, target: string) =>
    api().delete(`${users}/${target}`).auth(by.access, bearer).send({ confirmed: true });
  const register = (email: string, ip = '192.0.2.51') => api().post(`${auth}/register`)
    .set('X-Forwarded-For', ip).send({ email, firstName: 'Camille', lastName: 'Recette', password });
  const login = (email: string, value = password) => api().post(`${auth}/login`)
    .set('X-Forwarded-For', '192.0.2.62').send({ email, password: value });

  async function assertRevoked(old: Session) {
    await get(profile, old).expect(401);
    await refresh(old).expect(401);
  }

  it('sérialise les opérations concurrentes et protège le dernier admin malgré une invitation en attente', async () => {
    const a = { id: adminId };
    const [b] = await Promise.all([makeUser('ADMIN'), makeUser('ADMIN', 'ACTIVE', true)]);
    const aSession = admin;
    const bSession = await session(b.id);
    const result = await Promise.all([
      changeStatus(aSession, b.id, 'SUSPENDED'),
      changeRole(bSession, a.id, 'ADMIN', 'USER'),
    ]);
    expect(result.map(response => response.status).sort((a, b) => a - b)).toEqual([204, 401]);
    const [last, surviving, revoked] = result[0].status === 204
      ? [a, aSession, bSession] : [b, bSession, aSession];
    await assertRevoked(revoked);
    await changeStatus(surviving, last.id, 'SUSPENDED').expect(409);
    await changeRole(surviving, last.id, 'ADMIN', 'USER').expect(409);
    await remove(surviving, last.id).expect(409);
    await remove(surviving, 'me').expect(409);
    await get(users, surviving).expect(200);
    // Le survivant dépend de l'ordre de la course : les scénarios suivants agissent en son nom.
    admin = surviving;
    adminId = last.id;
  });

  it('conserve le 201 immédiat et le même 409 pour tous les comptes existants', async () => {
    const now = mailbox();
    const registered = fromResponse(await register(now).expect(201));
    expect((await get(profile, registered).expect(200)).body.role).toBe('USER');
    const [suspended, linked, invited] = await Promise.all([
      makeUser('USER', 'SUSPENDED'), makeUser('USER'), makeUser('USER', 'ACTIVE', true),
    ]);
    const conflicts = [];
    for (const email of [now.toUpperCase(), suspended.email, linked.email, invited.email]) {
      const response = await register(email).expect(409);
      expect(response.get('Set-Cookie')).toBeUndefined();
      conflicts.push(response.body);
    }
    expect(conflicts).toEqual(Array(4).fill(conflicts[0]));
    expect(await prisma.user.findUnique({ where: { email: suspended.email } })).toMatchObject({ status: 'SUSPENDED' });
    expect(await prisma.user.findUnique({ where: { email: linked.email } })).toMatchObject({ googleId: linked.googleId, passwordHash: null });
    expect(await prisma.user.findUnique({ where: { email: invited.email } })).toMatchObject({ passwordSetupPending: true });
    const address = mailbox();
    const duplicates = await Promise.all([register(address, '192.0.2.52'), register(address.toUpperCase(), '192.0.2.52')]);
    expect(duplicates.map(result => result.status).sort((a, b) => a - b)).toEqual([201, 409]);
    expect(await prisma.user.count({ where: { email: address } })).toBe(1);
  });

  async function google(email: string, googleId: string, link?: Session, callbackStatus = 303) {
    let nonce: string | null = null;
    const exchange = vi.spyOn(OAuth2Client.prototype, 'getToken')
      .mockImplementation(async () => ({ tokens: { id_token: 'fictif' }, res: null }));
    const verify = vi.spyOn(OAuth2Client.prototype, 'verifyIdToken').mockImplementation(async () =>
      new LoginTicket(undefined, {
        iss: 'https://accounts.google.com', aud: 'client-test', sub: googleId, iat: 0, exp: 100,
        email, email_verified: true, nonce,
      } as NonNullable<ReturnType<LoginTicket['getPayload']>>));
    try {
      const browser = request.agent(app.getHttpServer());
      const initiation = browser.post(`${auth}/google/${link ? 'link' : 'start'}`).set('X-Forwarded-For', '192.0.2.63');
      if (link) initiation.auth(link.access, bearer);
      const start = await initiation.expect(200);
      const { searchParams } = new URL(start.body.authorizationUrl);
      nonce = searchParams.get('nonce');
      const callback = await browser.get(`${auth}/google/callback`).set('X-Forwarded-For', '192.0.2.63')
        .query({ code: 'fictif', state: searchParams.get('state') }).expect(callbackStatus);
      if (callbackStatus !== 303) {
        expect(callback.get('Set-Cookie')?.some(value => value.startsWith('projetassos_refresh=')) ?? false).toBe(false);
        return undefined;
      }
      return link ? undefined : fromResponse(await api().post(`${auth}/refresh`)
        .set('X-Forwarded-For', '192.0.2.63').set('Cookie', refreshCookie(callback)).expect(200));
    } finally {
      exchange.mockRestore();
      verify.mockRestore();
    }
  }

  it('révoque les sessions locales et Google à la promotion et à la rétrogradation', async () => {
    const email = mailbox();
    const googleId = randomUUID();
    const local = fromResponse(await register(email, '192.0.2.53').expect(201));
    const id = (await get(profile, local).expect(200)).body.id;
    await google(email, googleId, local);
    await get(profile, local).expect(200);
    const federated = (await google(email, googleId))!;
    await get(users, federated).expect(403);

    await changeRole(admin, id, 'USER', 'ADMIN').expect(204);
    await assertRevoked(local);
    await assertRevoked(federated);
    const elevatedLocal = fromResponse(await login(email).expect(200));
    const elevatedGoogle = (await google(email, googleId))!;
    await get(users, elevatedLocal).expect(200);
    await get(users, elevatedGoogle).expect(200);

    await changeRole(elevatedLocal, id, 'ADMIN', 'USER').expect(204);
    await assertRevoked(elevatedLocal);
    await assertRevoked(elevatedGoogle);
    const member = (await google(email, googleId))!;
    await get(users, member).expect(403);
    await api().delete(`${auth}/google/link`).auth(member.access, bearer).expect(204);
    await assertRevoked(member);
    expect(await prisma.user.findUnique({ where: { id } })).toMatchObject({ googleId: null, role: 'USER' });
    await login(email).expect(200);
  });

  it('refuse Google pendant la suspension et ne restaure aucune session Google à la réactivation', async () => {
    const email = mailbox();
    const googleId = randomUUID();
    const local = fromResponse(await register(email, '192.0.2.56').expect(201));
    const id = (await get(profile, local).expect(200)).body.id;
    await google(email, googleId, local);
    const federated = (await google(email, googleId))!;
    await changeStatus(admin, id, 'SUSPENDED').expect(204);
    await assertRevoked(local);
    await assertRevoked(federated);
    await google(email, googleId, undefined, 401);
    await changeStatus(admin, id, 'ACTIVE').expect(204);
    await assertRevoked(federated);
    const renewed = (await google(email, googleId))!;
    await get(profile, renewed).expect(200);
    await get(users, renewed).expect(403);
  });

  it('sérialise la promotion et la suspension, conserve les révocations à la réactivation et à la suppression', async () => {
    const email = mailbox();
    const before = fromResponse(await register(email, '192.0.2.54').expect(201));
    const id = (await get(profile, before).expect(200)).body.id;
    await Promise.all([
      changeRole(admin, id, 'USER', 'ADMIN').expect(204),
      changeStatus(admin, id, 'SUSPENDED').expect(204),
    ]);
    await assertRevoked(before);
    await login(email).expect(401);
    await changeStatus(admin, id, 'ACTIVE').expect(204);
    await assertRevoked(before);
    const after = fromResponse(await login(email).expect(200));
    await get(users, after).expect(200);
    await changeStatus(admin, id, 'ACTIVE').expect(204);
    await changeRole(admin, id, 'ADMIN', 'ADMIN').expect(204);
    await get(users, after).expect(200);
    await remove(admin, id).expect(204);
    await assertRevoked(after);
    await login(email).expect(401);
  });

  it('trace la suppression d’une entrée du journal sans recopier sa description et la réserve aux admins', async () => {
    const member = fromResponse(await register(mailbox(), '192.0.2.57').expect(201));
    const memberId = (await get(profile, member).expect(200)).body.id;
    await changeStatus(admin, memberId, 'SUSPENDED').expect(204);
    const entry = await prisma.activityLog.findFirstOrThrow({
      where: { targetId: memberId, action: 'SUSPEND' }, orderBy: { createdAt: 'desc' },
    });
    const removeEntry = (by: Session) => api().delete(`/api/v1/admin/journal/${entry.id}`).auth(by.access, bearer).send({ confirmed: true });
    const other = fromResponse(await register(mailbox(), '192.0.2.58').expect(201));
    await removeEntry(other).expect(403);
    await removeEntry(admin).expect(204);
    expect(await prisma.activityLog.findUnique({ where: { id: entry.id } })).toBeNull();
    const trace = await prisma.activityLog.findFirstOrThrow({ where: { target: 'ACTIVITY_LOG', targetId: entry.id } });
    expect(trace).toMatchObject({ action: 'DELETE', userId: adminId });
    expect(trace.description).toBe(
      `Entrée du journal supprimée manuellement (SUSPEND · ACCOUNT · ${entry.createdAt.toISOString()}).`,
    );
    await removeEntry(admin).expect(404);
  });

  it('préserve le parcours e-mail et révoque les sessions lors du changement de mot de passe', async () => {
    const oldEmail = mailbox();
    const otherEmail = mailbox();
    const before = fromResponse(await register(oldEmail, '192.0.2.55').expect(201));
    const other = fromResponse(await login(oldEmail).expect(200));
    await api().post(`${auth}/email/change`).auth(before.access, bearer).send({ email: otherEmail }).expect(202);
    const [recipient, purpose, token] = mail.send.mock.lastCall!;
    expect([recipient, purpose]).toEqual([otherEmail, 'EMAIL_CHANGE']);
    await api().post(`${auth}/email/confirm`).send({ token }).expect(204);
    expect((await get(profile, before).expect(200)).body.email).toBe(otherEmail);
    await login(oldEmail).expect(401);
    const newPassword = randomBytes(24).toString('base64url');
    await api().post(`${auth}/password/change`).auth(before.access, bearer)
      .send({ currentPassword: password, password: newPassword, passwordConfirmation: newPassword }).expect(204);
    await assertRevoked(before);
    await assertRevoked(other);
    await login(otherEmail, newPassword).expect(200);
  });

  it('compte les tentatives par IP réelle sans pénaliser la connexion, puis laisse inscrire après expiration', async () => {
    const appExpress = app.getHttpAdapter().getInstance();
    appExpress.set('trust proxy', false);
    const email = mailbox();
    try {
      await register(email).expect(201);
      for (let index = 1; index <= 5; index++)
        await register(email, `192.0.2.${index}`).expect(409);
      const refused = await register(mailbox(), '192.0.2.100').expect(429);
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
      expect(refused.body).toEqual({ statusCode: 429, message: 'Trop de tentatives. Réessayez plus tard.' });
      await login(email).expect(200);
      const clock = performance.now.bind(performance);
      const elapsed = vi.spyOn(performance, 'now').mockImplementation(() => clock() + 60_001);
      try { await register(mailbox()).expect(201); }
      finally { elapsed.mockRestore(); }
    } finally {
      appExpress.set('trust proxy', trustProxyIp);
    }
  });

  // ------------------------------------------------------------------
  // Renvoi d'invitation et notification de retrait d'avatar.
  // Chaque appel utilise une IP de recette distincte pour ne pas consommer le quota d'authentification des autres tests.
  // ------------------------------------------------------------------
  describe('7B.2 — invitations et avatars', () => {
    let owner: Session & { id?: string };
    let ownerId: string;
    let ip = 10;
    const nextIp = () => `198.51.100.${(ip++ % 250) + 1}`;
    const invite = (by: Session, email: string) => api().post(`${users}/invitations`).set('X-Forwarded-For', nextIp())
      .auth(by.access, bearer).send({ email, firstName: 'Inès', lastName: 'Invitée', role: 'USER' });
    const resend = (by: Session, id: string, from = nextIp()) =>
      api().post(`${users}/${id}/invitation/resend`).set('X-Forwarded-For', from).auth(by.access, bearer);
    const complete = (token: string) => api().post(`${auth}/invitations/complete`).set('X-Forwarded-For', nextIp())
      .send({ token, password, passwordConfirmation: password });
    const invitationTokens = (email: string) =>
      mail.send.mock.calls.filter(([to, purpose]) => to === email && purpose === 'INVITATION').map(([, , token]) => token);
    const activeInvitations = (userId: string) => prisma.accountToken.findMany({
      where: { userId, purpose: 'INVITATION', revokedAt: null, consumedAt: null },
    });
    // Simule l'écoulement du délai entre deux envois sans attendre une minute réelle.
    const age = (userId: string, minutes: number) => prisma.accountToken.updateMany({
      where: { userId, purpose: 'INVITATION' },
      data: { createdAt: new Date(Date.now() - minutes * 60_000) },
    });

    beforeAll(async () => {
      ownerId = (await makeUser('ADMIN')).id;
      owner = await session(ownerId);
    });

    it('renvoie sur le même compte, révoque l’ancien lien, applique le délai et garde le jeton à usage unique', async () => {
      const email = mailbox();
      const { body: { id } } = await invite(owner, email).expect(201);
      const [first] = invitationTokens(email);
      const early = await resend(owner, id).expect(429);
      expect(Number(early.headers['retry-after'])).toBeGreaterThan(0);
      expect(early.body.message).toMatch(/Une invitation vient d’être envoyée/);

      await age(id, 2);
      const before = Date.now();
      const resent = await resend(owner, id).expect(202);
      expect(resent.body).toEqual({ validityMinutes: 1440 });
      const tokens = invitationTokens(email);
      expect(tokens).toHaveLength(2);
      const second = tokens[1];
      expect(second).not.toBe(first);
      // Aucun second compte : une seule ligne pour cette adresse, le courriel part vers l'adresse existante.
      expect(await prisma.user.count({ where: { email } })).toBe(1);
      const [active] = await activeInvitations(id);
      expect(active.expiresAt.getTime() - before).toBeGreaterThanOrEqual(1440 * 60_000 - 5_000);
      expect(active.expiresAt.getTime() - before).toBeLessThanOrEqual(1440 * 60_000 + 60_000);

      await complete(first).expect(400);
      await complete(second).expect(204);
      await complete(second).expect(400);
      expect(await prisma.user.findUniqueOrThrow({ where: { id } })).toMatchObject({ passwordSetupPending: false });
      // Compte activé : plus de lien de premier mot de passe par ce mécanisme.
      await resend(owner, id).expect(409);
      expect(invitationTokens(email)).toHaveLength(2);
      const journal = await prisma.activityLog.findMany({ where: { target: 'ACCOUNT', targetId: id } });
      expect(journal.map(entry => entry.description)).toContain('Lien d’invitation renouvelé ; les liens précédents sont révoqués.');
      for (const entry of journal) for (const token of [first, second]) expect(entry.description).not.toContain(token);
    });

    it('permet le renvoi après expiration et le nouveau lien fonctionne', async () => {
      const email = mailbox();
      const { body: { id } } = await invite(owner, email).expect(201);
      const [expired] = invitationTokens(email);
      await prisma.accountToken.updateMany({
        where: { userId: id, purpose: 'INVITATION' },
        data: { createdAt: new Date(Date.now() - 25 * 3_600_000), expiresAt: new Date(Date.now() - 3_600_000) },
      });
      await complete(expired).expect(400);
      await resend(owner, id).expect(202);
      await complete(invitationTokens(email)[1]).expect(204);
    });

    it('sérialise deux renvois simultanés : un seul nouveau lien valide', async () => {
      const email = mailbox();
      const { body: { id } } = await invite(owner, email).expect(201);
      await age(id, 2);
      const results = await Promise.all([resend(owner, id), resend(owner, id)]);
      expect(results.map(result => result.status).sort((a, b) => a - b)).toEqual([202, 429]);
      expect(await activeInvitations(id)).toHaveLength(1);
      expect(invitationTokens(email)).toHaveLength(2);
    });

    it('refuse les comptes non éligibles, les non-administrateurs et applique le quota par IP', async () => {
      const suspended = await makeUser('USER', 'SUSPENDED', true);
      await resend(owner, suspended.id).expect(409);
      await resend(owner, randomUUID()).expect(404);
      const member = await makeUser('USER');
      await resend(await session(member.id), suspended.id).expect(403);
      const sent = mail.send.mock.calls.length;
      // Quota des routes de comptes : 30 requêtes par minute et par IP, puis 429.
      const statuses: number[] = [];
      for (let index = 0; index < 31; index++) statuses.push((await resend(owner, suspended.id, '203.0.113.200')).status);
      expect(statuses.slice(0, 30).every(status => status === 409)).toBe(true);
      expect(statuses[30]).toBe(429);
      expect(mail.send.mock.calls.length).toBe(sent);
    });

    it('révoque le lien quand le relais SMTP ne confirme pas l’envoi et autorise un nouvel essai', async () => {
      const email = mailbox();
      const { body: { id } } = await invite(owner, email).expect(201);
      await age(id, 2);
      mail.send.mockRejectedValueOnce(new ServiceUnavailableException());
      await resend(owner, id).expect(503);
      const undelivered = invitationTokens(email)[1];
      // Ni l'ancien lien (révoqué par le renvoi) ni le lien non confirmé ne restent utilisables.
      expect(await activeInvitations(id)).toHaveLength(0);
      await complete(undelivered).expect(400);
      const journal = await prisma.activityLog.findMany({ where: { target: 'ACCOUNT', targetId: id }, orderBy: { createdAt: 'asc' } });
      expect(journal.at(-1)?.description).toMatch(/non confirmé par le relais SMTP/);
      // Un jeton révoqué ne bloque pas le délai : l'administrateur peut renvoyer immédiatement.
      await resend(owner, id).expect(202);
      await complete(invitationTokens(email)[2]).expect(204);
    });

    async function withPhoto() {
      const user = await makeUser('USER');
      const mediaId = randomUUID();
      await prisma.media.create({ data: { id: mediaId, path: `avatars/${mediaId}.webp`, name: 'Avatar', type: 'IMAGE', format: 'WEBP', sizeBytes: 10n } });
      await prisma.profile.update({ where: { userId: user.id }, data: { avatarKind: 'PERSONAL', avatarMediaId: mediaId } });
      return { user, mediaId };
    }
    const resetAvatar = (by: Session, id: string) =>
      api().delete(`${users}/${id}/avatar`).set('X-Forwarded-For', nextIp()).auth(by.access, bearer).send({ confirmed: true });
    const photoNotifications = (userId: string) => prisma.notification.findMany({
      where: { userId, message: 'Votre photo de profil a été retirée par l’administration.' },
    });

    it('notifie le membre quand un administrateur retire effectivement sa photo, une seule fois', async () => {
      const { user, mediaId } = await withPhoto();
      await resetAvatar(owner, user.id).expect(204);
      const [notification] = await photoNotifications(user.id);
      expect(notification).toMatchObject({ type: 'MODERATION', title: 'Photo de profil retirée', isRead: false });
      expect(await prisma.media.findUnique({ where: { id: mediaId } })).toBeNull();
      const journal = await prisma.activityLog.findMany({ where: { target: 'ACCOUNT', targetId: user.id } });
      expect(journal.map(entry => entry.description)).toContain('Photo de profil retirée par l’administration ; avatar par défaut rétabli.');
      // Aucune modification effective : ni nouvelle notification ni nouvelle entrée de journal.
      await resetAvatar(owner, user.id).expect(204);
      expect(await photoNotifications(user.id)).toHaveLength(1);
      expect(await prisma.activityLog.count({ where: { target: 'ACCOUNT', targetId: user.id } })).toBe(journal.length);
    });

    it('ne notifie pas sans photo retirée, lors d’un retrait par le membre ou d’une opération refusée', async () => {
      const preset = await makeUser('USER');
      await prisma.profile.update({ where: { userId: preset.id }, data: { avatarKind: 'PRESET', avatarPreset: '2' } });
      await resetAvatar(owner, preset.id).expect(204);
      expect(await photoNotifications(preset.id)).toHaveLength(0);

      const self = await withPhoto();
      await api().patch(`${profile.replace('/me', '')}/me/avatar`).auth((await session(self.user.id)).access, bearer)
        .send({ kind: 'DEFAULT' }).expect(200);
      expect(await photoNotifications(self.user.id)).toHaveLength(0);

      const refused = await withPhoto();
      const member = await makeUser('USER');
      await resetAvatar(await session(member.id), refused.user.id).expect(403);
      expect(await photoNotifications(refused.user.id)).toHaveLength(0);
      expect(await prisma.profile.findUniqueOrThrow({ where: { userId: refused.user.id } })).toMatchObject({ avatarMediaId: refused.mediaId });
    });

    it('sérialise deux retraits simultanés par deux administrateurs : une seule notification', async () => {
      const { user } = await withPhoto();
      const second = await session((await makeUser('ADMIN')).id);
      const results = await Promise.all([resetAvatar(owner, user.id), resetAvatar(second, user.id)]);
      expect(results.map(result => result.status)).toEqual([204, 204]);
      expect(await photoNotifications(user.id)).toHaveLength(1);
    });
  });
});
