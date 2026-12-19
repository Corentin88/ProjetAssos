import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { RuntimeConfig } from '../src/config/runtime.module.js';
import { configureHttp } from '../src/http.js';
import { PrismaService } from '../src/prisma/prisma.module.js';
import { AccountsService } from '../src/users/accounts.service.js';

const { sendMail } = vi.hoisted(() => ({ sendMail: vi.fn() }));
vi.mock('nodemailer', () => ({ createTransport: () => ({ sendMail }) }));

const isolatedUrl = process.env.PROJETASSOS_PASSWORD_RESET_TEST_DATABASE_URL;
const route = '/api/v1/auth/password/forgot';

describe.skipIf(!isolatedUrl)('Récupération avec PostgreSQL isolé et SMTP simulé', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let background: Promise<void>[];

  beforeAll(async () => {
    const databaseUrl = new URL(isolatedUrl!);
    if (databaseUrl.hostname !== '127.0.0.1' || databaseUrl.pathname !== '/projetassos_password_reset_test')
      throw new Error('Cette suite exige la base locale jetable projetassos_password_reset_test.');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(RuntimeConfig).useValue({
        databaseUrl, jwtSecret: randomBytes(32).toString('hex'),
        frontOrigin: 'http://localhost:5173', apiOrigin: 'http://localhost:3000',
        smtpUrl: new URL('smtp://127.0.0.1:9'), mailFrom: 'projetassos@example.test',
      }).compile();
    app = module.createNestApplication({ logger: false });
    configureHttp(app);
    await app.init();
    prisma = app.get(PrismaService);
    // Attendre les traitements détachés sans modifier la réponse HTTP ni la transaction.
    const accounts = app.get(AccountsService) as unknown as { sendReset(email: string): Promise<void> };
    const sendReset = accounts.sendReset.bind(accounts);
    vi.spyOn(accounts, 'sendReset').mockImplementation(email => {
      const pending = sendReset(email);
      background.push(pending);
      return pending;
    });
  });

  afterAll(async () => { await app?.close(); });
  beforeEach(() => {
    background = [];
    sendMail.mockReset().mockResolvedValue({ accepted: ['destinataire'], rejected: [] });
  });

  function makeUser(status: 'ACTIVE' | 'SUSPENDED' = 'ACTIVE') {
    return prisma.user.create({ data: {
      email: `${randomUUID()}@example.test`, passwordHash: 'hachage-fixture', status,
      profile: { create: { firstName: 'Camille', lastName: 'Recette' } },
    } });
  }

  function links(userId: string) {
    return prisma.accountToken.findMany({ where: { userId, purpose: 'PASSWORD_RESET' } });
  }

  async function forgot(...emails: string[]) {
    const responses = await Promise.all(emails.map(email => request(app.getHttpServer())
      .post(route).send({ email }).expect(202)));
    await Promise.allSettled(background);
    for (const response of responses) expect(response.text).toBe('');
  }

  it('sérialise les demandes simultanées et préserve le premier lien pendant le délai', async () => {
    const user = await makeUser();
    const second = await makeUser();
    const suspended = await makeUser('SUSPENDED');
    await forgot(user.email, user.email, second.email, suspended.email, 'inconnu@example.test');
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect(await links(suspended.id)).toEqual([]);
    const [first] = await links(user.id);
    expect(first).toMatchObject({ revokedAt: null, consumedAt: null });
    expect(first.expiresAt.getTime() - first.createdAt.getTime()).toBe(30 * 60_000);
    await forgot(user.email);
    expect(await links(user.id)).toEqual([first]);
    expect(sendMail).toHaveBeenCalledTimes(2);
    const mail = sendMail.mock.calls.find(([message]) => message.to === user.email)?.[0];
    const token = /[?]token=([\w-]+)/.exec(mail?.text ?? '')?.[1];
    expect(token).toBeTruthy();
    const password = randomBytes(24).toString('base64url');
    await request(app.getHttpServer()).post('/api/v1/auth/password/reset')
      .send({ token, password, passwordConfirmation: password }).expect(204);
    expect((await links(user.id))[0].consumedAt).toBeInstanceOf(Date);
  });

  it('réserve le délai même si SMTP échoue, puis autorise une récupération', async () => {
    const user = await makeUser();
    sendMail.mockRejectedValueOnce(new Error('Relais simulé indisponible.'));
    await forgot(user.email);
    expect(sendMail).toHaveBeenCalledTimes(1);
    const [first] = await links(user.id);
    await forgot(user.email);
    expect(sendMail).toHaveBeenCalledTimes(1);
    await prisma.accountToken.update({
      where: { id: first.id }, data: { createdAt: new Date(Date.now() - 60_001) },
    });
    await forgot(user.email);
    expect(sendMail).toHaveBeenCalledTimes(2);
    const records = await links(user.id);
    expect(records).toHaveLength(2);
    expect(records.find(record => record.id === first.id)?.revokedAt).toBeInstanceOf(Date);
    expect(records.find(record => record.id !== first.id)?.revokedAt).toBeNull();
  });
});
