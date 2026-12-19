import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LoginTicket, OAuth2Client } from 'google-auth-library';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { hashPassword } from '../src/auth/auth.service.js';
import { opaqueToken, SessionService, tokenHash } from '../src/auth/session.service.js';
import { RuntimeConfig } from '../src/config/runtime.module.js';
import { configureHttp } from '../src/http.js';
import { PrismaService } from '../src/prisma/prisma.module.js';
import { testRuntimeConfig } from './support/runtime-config.js';

const database = process.env.PROJETASSOS_SESSION_POLICY_TEST_DATABASE_URL;
const base = '/api/v1';
// Mot de passe de recette généré à chaque exécution : aucune valeur figée dans le dépôt.
const password = randomBytes(24).toString('base64url');
const front = 'https://association.example.test';
const hour = 3_600_000;
const day = 24 * hour;
const minute = 60_000;

function cookie(response: request.Response, name = 'projetassos_refresh') {
  const values = response.get('Set-Cookie');
  const header = values?.find(value => value.startsWith(`${name}=`));
  if (!header) throw new Error('Cookie attendu absent.');
  return { header, value: header.split(';')[0] };
}

describe.skipIf(!database)('Politique de session et intégrité PostgreSQL', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let now: number;
  let ip = 0;
  let member: { id: string; email: string };
  let admin: typeof member;
  const api = () => request(app.getHttpServer());
  const post = (path: string) => api().post(base + path).set('X-Forwarded-For', `192.0.2.${++ip}`);
  const login = (account: typeof member, rememberMe?: boolean) => post('/auth/login').send({ email: account.email, password, rememberMe });
  const refresh = (value: string) => post('/auth/refresh').set('Cookie', value);
  const auth = (call: request.Test, access: string) => call.auth(access, { type: 'bearer' });
  const profile = (access: string) => auth(api().get(base + '/profiles/me'), access);
  const activity = (access: string) => auth(post('/auth/activity'), access);
  const access = (response: request.Response) => response.body.accessToken as string;
  async function sessionFor(value: string) {
    return (await prisma.refreshToken.findUniqueOrThrow({
      where: { tokenHash: tokenHash(value.split('=')[1]) }, include: { session: true },
    })).session;
  }

  beforeAll(async () => {
    const databaseUrl = new URL(database!);
    if (databaseUrl.hostname !== '127.0.0.1' || databaseUrl.pathname !== '/projetassos_session_policy_test')
      throw new Error('Cette suite exige la base locale jetable projetassos_session_policy_test.');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(RuntimeConfig).useValue(testRuntimeConfig({
        databaseUrl, jwtSecret: randomBytes(32).toString('base64url'), frontOrigin: front, apiOrigin: front,
        googleClientId: 'client-fictif', googleClientSecret: 'secret-fictif',
        googleRedirectUri: front + base + '/auth/google/callback', trustProxyIp: '127.0.0.1',
      })).compile();
    app = module.createNestApplication({ logger: false });
    configureHttp(app);
    await app.init();
    prisma = app.get(PrismaService);
    const passwordHash = await hashPassword(password);
    const actor = (role: 'ADMIN' | 'USER', googleId: string) => prisma.user.create({
      data: { role, googleId, email: `${randomUUID()}@example.test`, passwordHash,
        profile: { create: { firstName: 'Camille', lastName: 'Recette' } } },
      select: { id: true, email: true },
    });
    member = await actor('USER', 'membre-fictif');
    admin = await actor('ADMIN', 'admin-fictif');
  });
  beforeEach(() => {
    now = Math.floor(Date.now() / 1000) * 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => { await app?.close(); });

  it('applique les quatre plafonds et les attributs des cookies en HTTPS', async () => {
    for (const [account, persistent, maximum] of [
      [member, false, day], [member, true, 30 * day], [admin, false, 8 * hour], [admin, true, day],
    ] as const) {
      const connected = await login(account, persistent).expect(200);
      const issued = cookie(connected);
      expect(connected.body.expiresIn).toBe(900);
      const { iat, exp } = JSON.parse(Buffer.from(access(connected).split('.')[1], 'base64url').toString()) as { iat: number; exp: number };
      expect(exp - iat).toBe(900);
      expect(issued.header).toContain('HttpOnly');
      expect(issued.header).toContain('Secure');
      expect(issued.header).toContain('SameSite=Lax');
      expect(issued.header).toContain('Path=/api/v1/auth');
      expect(issued.header).not.toMatch(/; Domain=|; Max-Age=/i);
      if (persistent) expect(issued.header).toContain(`Expires=${new Date(now + maximum).toUTCString()}`);
      else expect(issued.header).not.toMatch(/; Expires=/i);
      expect(await sessionFor(issued.value)).toMatchObject({
        persistent, createdAt: new Date(now), lastActivityAt: new Date(now), expiresAt: new Date(now + maximum),
      });
    }
    await login(member).expect(200).expect(response => expect(cookie(response).header).not.toContain('Expires='));
    await post('/auth/login').send({ email: member.email, password, rememberMe: 'true' }).expect(400);
    await post('/auth/google/start').send({ rememberMe: null }).expect(400);
  });

  it('ignore le renouvellement, le polling et la simple consultation pour les limites d’inactivité', async () => {
    for (const [account, persistent, inactivity] of [
      [member, false, 2 * hour], [member, true, 7 * day], [admin, false, hour], [admin, true, hour],
    ] as const) {
      const connectedAt = now;
      const issued = cookie(await login(account, persistent).expect(200));
      now += inactivity - minute;
      const renewed = await refresh(issued.value).expect(200);
      await profile(access(renewed)).expect(200);
      await auth(api().get(base + '/me/notifications'), access(renewed)).expect(200);
      const next = cookie(renewed).value;
      expect((await sessionFor(next)).lastActivityAt).toEqual(new Date(connectedAt));
      now += minute;
      await profile(access(renewed)).expect(401);
      const denied = await refresh(next).expect(401);
      expect(cookie(denied).value).toBe('projetassos_refresh=');
    }
  });

  it('enregistre une interaction authentifiée avec temporisation et sans effet après expiration', async () => {
    await post('/auth/activity').expect(401);
    for (const [account, persistent, inactivity] of [
      [member, false, 2 * hour], [admin, false, hour], [admin, true, hour],
    ] as const) {
      const issued = await login(account, persistent).expect(200);
      const value = cookie(issued).value;
      const began = now;
      await activity(access(issued)).set('Origin', 'https://autre.example.test').expect(403);
      now += inactivity - 5 * minute;
      const refreshed = await refresh(value).expect(200);
      const renewedValue = cookie(refreshed).value;
      await activity(access(refreshed)).expect(204);
      const lastActivity = now;
      expect((await sessionFor(renewedValue)).lastActivityAt).toEqual(new Date(lastActivity));
      now += 20_000;
      await activity(access(refreshed)).expect(204);
      expect((await sessionFor(renewedValue)).lastActivityAt).toEqual(new Date(lastActivity));
      now = began + inactivity;
      await profile(access(refreshed)).expect(200);
      now = lastActivity + inactivity - minute;
      const finalRefresh = await refresh(renewedValue).expect(200);
      now += minute;
      await activity(access(finalRefresh)).expect(401);
    }
  });

  it('publie les deux échéances sans écrire, puis répercute l’activité sur les autres requêtes', async () => {
    const issued = await login(admin).expect(200);
    const started = now;
    const timing = () => auth(api().get(base + '/auth/session'), access(issued));
    now += 10 * minute;
    expect((await timing().expect(200).expect('Cache-Control', 'no-store')).body).toMatchObject({
      now, absoluteExpiresAt: started + 8 * hour, inactivityExpiresAt: started + hour,
    });
    expect((await timing().expect(200)).body.inactivityExpiresAt).toBe(started + hour);
    await activity(access(issued)).expect(204);
    expect((await timing().expect(200)).body.inactivityExpiresAt).toBe(now + hour);
    await auth(post('/auth/logout'), access(issued)).expect(204);
    await timing().expect(401);
  });

  it('conserve la date absolue malgré plusieurs rotations et interactions', async () => {
    const opened = await login(member, true).expect(200);
    const start = now;
    const deadline = now + 30 * day;
    let active = opened;
    for (const days of [6, 12, 18, 24, 29]) {
      now = start + days * day;
      active = await refresh(cookie(active).value).expect(200);
      await activity(access(active)).expect(204);
      expect(cookie(active).header).toContain(`Expires=${new Date(deadline).toUTCString()}`);
      expect((await sessionFor(cookie(active).value)).createdAt).toEqual(new Date(start));
    }
    now = deadline - minute;
    active = await refresh(cookie(active).value).expect(200);
    now += minute;
    await profile(access(active)).expect(401);
    await refresh(cookie(active).value).expect(401);
  });

  it('révoque les rotations concurrentes d’un même jeton et invalide le JWT déjà délivré', async () => {
    const issued = await login(member).expect(200);
    const value = cookie(issued).value;
    const results = await Promise.all([refresh(value), refresh(value)]);
    expect(results.map(response => response.status).sort((a, b) => a - b)).toEqual([200, 401]);
    const accepted = results.find(response => response.status === 200)!;
    await refresh(cookie(accepted).value).expect(401);
    await profile(access(accepted)).expect(401);
    expect((await sessionFor(value)).revokedAt).not.toBeNull();
  });

  it('sérialise la déconnexion et le renouvellement et efface le cookie', async () => {
    const issued = await login(admin, true).expect(200);
    const value = cookie(issued).value;
    const [rotated, logout] = await Promise.all([refresh(value), auth(post('/auth/logout'), access(issued)).expect(204)]);
    expect([200, 401]).toContain(rotated.status);
    expect(cookie(logout).value).toBe('projetassos_refresh=');
    await refresh(value).expect(401);
    if (rotated.status === 200) await refresh(cookie(rotated).value).expect(401);
    await profile(access(issued)).expect(401);
    const staleLogout = await auth(post('/auth/logout').set('Cookie', value), access(issued)).expect(401);
    expect(cookie(staleLogout).value).toBe('projetassos_refresh=');
  });

  it('conserve les lignes historiques tout en refusant leurs JWT et jetons de renouvellement', async () => {
    const raw = opaqueToken();
    const expiresAt = new Date(now + 30 * day);
    const legacy = await prisma.session.create({ data: {
      userId: member.id, expiresAt, refreshTokens: { create: { expiresAt, tokenHash: tokenHash(raw) } },
    } });
    expect(legacy.lastActivityAt).toBeNull();
    expect(legacy.persistent).toBe(false);
    await refresh(`projetassos_refresh=${raw}`).expect(401);
    const legacyAccess = await app.get(SessionService).access(member.id, legacy.id);
    await profile(legacyAccess.accessToken).expect(401);
    expect(await prisma.session.findUnique({ where: { id: legacy.id } })).not.toBeNull();
  });

  it('applique le choix Google lié au state signé et le plafond du rôle authentifié', async () => {
    const exchange = vi.spyOn(OAuth2Client.prototype, 'getToken').mockImplementation(async () => ({
      tokens: { id_token: 'jeton-fictif' }, res: null,
    }));
    for (const [account, sub, rememberMe, maximum] of [
      [member, 'membre-fictif', false, day], [member, 'membre-fictif', true, 30 * day], [admin, 'admin-fictif', true, day],
    ] as const) {
      const start = await post('/auth/google/start').send({ rememberMe }).expect(200);
      const flow = cookie(start, 'projetassos_google');
      const url = new URL(start.body.authorizationUrl as string);
      const state = url.searchParams.get('state')!;
      vi.spyOn(OAuth2Client.prototype, 'verifyIdToken').mockImplementation(async () => new LoginTicket(undefined, {
        iss: 'https://accounts.google.com', aud: 'client-fictif', sub, email: account.email, email_verified: true,
        nonce: url.searchParams.get('nonce')!,
      } as NonNullable<ReturnType<LoginTicket['getPayload']>>));
      const callback = () => api().get(base + '/auth/google/callback').set('Cookie', flow.value);
      const completed = await callback().query({ code: 'code-fictif', state, rememberMe: !rememberMe }).expect(303);
      expect(completed.headers.location).toBe(front + '/#/connexion?google=ok');
      const issued = cookie(completed);
      expect(issued.header.includes('Expires=')).toBe(rememberMe);
      expect(await sessionFor(issued.value)).toMatchObject({ persistent: rememberMe, expiresAt: new Date(now + maximum) });
    }
    const start = await post('/auth/google/start').expect(200);
    const flow = cookie(start, 'projetassos_google').value;
    const state = new URL(start.body.authorizationUrl as string).searchParams.get('state')!;
    const callback = () => api().get(base + '/auth/google/callback').set('Cookie', flow);
    const calls = exchange.mock.calls.length;
    await callback().query({ error: 'access_denied', state }).expect(303).expect('Location', front + '/#/connexion?google=annule');
    await callback().query({ code: 'fictif', state: 'x'.repeat(43) }).expect(400);
    now += 10 * minute;
    await callback().query({ code: 'fictif', state }).expect(400);
    expect(exchange).toHaveBeenCalledTimes(calls);
  });
});
