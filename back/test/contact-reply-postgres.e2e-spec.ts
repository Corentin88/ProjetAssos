import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { SessionService } from '../src/auth/session.service.js';
import { RuntimeConfig } from '../src/config/runtime.module.js';
import { configureHttp } from '../src/http.js';
import { PrismaService } from '../src/prisma/prisma.module.js';

const { sendMail } = vi.hoisted(() => ({ sendMail: vi.fn() }));
vi.mock('nodemailer', () => ({ createTransport: () => ({ sendMail }) }));

const isolatedUrl = process.env.PROJETASSOS_R02_TEST_DATABASE_URL;
const frontOrigin = 'http://localhost:5173';
const root = '/api/v1/admin/contact';
const email = 'contact@example.test';
const accepted = { accepted: [email], rejected: [] };
const text = 'Merci pour votre message.';

describe.skipIf(!isolatedUrl)('Réponses de contact sur PostgreSQL isolé et SMTP simulé', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let token: string;
  let memberToken: string;
  const jwtSecret = randomBytes(32).toString('hex');

  async function start() {
    const databaseUrl = new URL(isolatedUrl!);
    if (databaseUrl.hostname !== '127.0.0.1' || databaseUrl.pathname !== '/projetassos_r02_diagnostic')
      throw new Error('Cette suite exige la base locale jetable projetassos_r02_diagnostic.');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(RuntimeConfig).useValue({
        databaseUrl, jwtSecret, frontOrigin, apiOrigin: 'http://localhost:3000',
        smtpUrl: new URL('smtp://smtp.example.test'), mailFrom: 'projetassos@example.test',
      }).compile();
    app = module.createNestApplication({ logger: false });
    configureHttp(app);
    await app.init();
    prisma = app.get(PrismaService);
  }

  beforeAll(async () => {
    await start();
    const sessions = app.get(SessionService);
    async function connect(role: 'ADMIN' | 'USER') {
      const user = await prisma.user.create({ data: {
        role, email: `${randomUUID()}@example.test`, googleId: randomUUID(),
        profile: { create: { firstName: 'Émilie', lastName: 'Recette' } },
      } });
      const session = await prisma.$transaction(tx => sessions.create(tx, user.id));
      return (await sessions.access(user.id, session.session.id)).accessToken;
    }
    token = await connect('ADMIN');
    memberToken = await connect('USER');
  });
  afterAll(async () => { await app?.close(); });
  beforeEach(() => { sendMail.mockReset().mockResolvedValue(accepted); });

  function makeContact(subject = 'Contact de recette', repliedAt?: Date) {
    return prisma.contactMessage.create({ data: {
      subject, message: 'Un message de contact de recette.', email, firstName: 'Alix', lastName: 'Recette', repliedAt,
    } });
  }
  const api = () => request(app.getHttpServer());
  const post = (id: string, operationId = randomUUID(), message = text) =>
    api().post(`${root}/${id}/reply`).auth(token, { type: 'bearer' }).send({ operationId, message });
  const resolveReply = (id: string, operationId: string, status: 'SENT' | 'FAILED', bearer = token) =>
    api().patch(`${root}/${id}/replies/${operationId}`).auth(bearer, { type: 'bearer' }).send({ status });
  const getStatus = (id: string) => prisma.contactReply.findUniqueOrThrow({ where: { id } }).then(reply => reply.status);

  it('enregistre l’intention avant SMTP puis la réponse et le journal après acceptation', async () => {
    const legacyDate = new Date('2026-11-15T12:00:00Z');
    const legacy = await makeContact('Ancienne réponse', legacyDate);
    const contact = await makeContact();
    const operationId = randomUUID();
    sendMail.mockImplementationOnce(async mail => {
      expect(await getStatus(operationId)).toBe('PENDING');
      expect(mail).toMatchObject({ to: { address: email }, messageId: `<contact.${operationId}@localhost>` });
      return accepted;
    });
    const result = await post(contact.id, operationId).expect(200);
    expect(result.body).toMatchObject({ id: operationId, status: 'SENT' });
    expect(result.body).not.toHaveProperty('requestHash');
    expect(await getStatus(operationId)).toBe('SENT');
    expect(await prisma.contactMessage.findUnique({ where: { id: contact.id } }))
      .toMatchObject({ isRead: true, repliedAt: expect.any(Date) });
    expect(await prisma.activityLog.count({ where: { targetId: contact.id, action: 'UPDATE' } })).toBe(1);
    const list = (await api().get(root).auth(token, { type: 'bearer' }).expect(200)).body;
    expect(list.find((row: { id: string }) => row.id === legacy.id)).toMatchObject({ repliedAt: legacyDate.toISOString(), replies: [] });
    await post(contact.id, operationId).expect(200);
    await post(contact.id, operationId, 'Texte différent').expect(409);
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('enregistre un refus avant acceptation et permet un nouvel envoi volontaire', async () => {
    const contact = await makeContact();
    const operationId = randomUUID();
    sendMail.mockRejectedValueOnce(Object.assign(new Error('Destinataire refusé'), {
      code: 'EENVELOPE', command: 'RCPT TO', responseCode: 550,
    }));
    await post(contact.id, operationId).expect(200).expect(response => expect(response.body.status).toBe('FAILED'));
    expect(await getStatus(operationId)).toBe('FAILED');
    expect((await prisma.contactMessage.findUniqueOrThrow({ where: { id: contact.id } })).repliedAt).toBeNull();
    await post(contact.id, operationId).expect(200);
    expect(sendMail).toHaveBeenCalledTimes(1);
    await post(contact.id).expect(200).expect(response => expect(response.body.status).toBe('SENT'));
    expect(sendMail).toHaveBeenCalledTimes(2);
  });

  it('bloque les renvois après acceptation SMTP et rollback PostgreSQL, puis permet une confirmation manuelle', async () => {
    const contact = await makeContact('R02 finalisation');
    const operationId = randomUUID();
    await prisma.$executeRaw`
      CREATE OR REPLACE FUNCTION r02_block_contact_update() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF OLD.subject = 'R02 finalisation' AND NEW.replied_at IS DISTINCT FROM OLD.replied_at THEN
          RAISE EXCEPTION 'Échec PostgreSQL de recette après acceptation';
        END IF;
        RETURN NEW;
      END $$`;
    await prisma.$executeRaw`
      CREATE OR REPLACE TRIGGER r02_block_contact_update BEFORE UPDATE ON contact_messages
      FOR EACH ROW EXECUTE FUNCTION r02_block_contact_update()`;
    try {
      await post(contact.id, operationId).expect(200).expect(response => expect(response.body.status).toBe('UNCERTAIN'));
    } finally {
      await prisma.$executeRaw`DROP TRIGGER r02_block_contact_update ON contact_messages`;
    }
    expect(await getStatus(operationId)).toBe('UNCERTAIN');
    expect((await prisma.contactMessage.findUniqueOrThrow({ where: { id: contact.id } })).repliedAt).toBeNull();
    await post(contact.id, operationId).expect(200).expect(response => expect(response.body.status).toBe('UNCERTAIN'));
    await post(contact.id).expect(409);
    await api().delete(`${root}/${contact.id}`).auth(token, { type: 'bearer' }).expect(409);
    await resolveReply(contact.id, operationId, 'SENT', memberToken).expect(403);
    await resolveReply(contact.id, operationId, 'SENT').expect(200);
    await resolveReply(contact.id, operationId, 'FAILED').expect(409);
    expect(await getStatus(operationId)).toBe('SENT');
    expect(sendMail).toHaveBeenCalledTimes(1);
    const logs = await prisma.activityLog.findMany({ where: { targetId: contact.id } });
    expect(logs).toMatchObject([{ description: 'Envoi de la réponse au contact confirmé manuellement.' }]);
  });

  it('sérialise deux clics et accepte une vraie deuxième réponse avec une nouvelle référence', async () => {
    const contact = await makeContact();
    const operationId = randomUUID();
    let notifyStarted!: () => void;
    let finishDelivery!: (result: typeof accepted) => void;
    const started = new Promise<void>(resolve => { notifyStarted = resolve; });
    const delivery = new Promise<typeof accepted>(resolve => { finishDelivery = resolve; });
    sendMail.mockImplementationOnce(async () => {
      notifyStarted();
      return delivery;
    });
    const first = post(contact.id, operationId).then(response => response);
    try {
      await started;
      await post(contact.id, operationId).expect(200).expect(response => expect(response.body.status).toBe('PENDING'));
      await post(contact.id).expect(409);
      await resolveReply(contact.id, operationId, 'FAILED').expect(409);
    } finally {
      finishDelivery(accepted);
    }
    expect((await first).body.status).toBe('SENT');
    expect(sendMail).toHaveBeenCalledTimes(1);
    const second = await post(contact.id, randomUUID(), 'Complément volontaire à la première réponse.').expect(200);
    expect(second.body.smtpMessageId).not.toContain(operationId);
    expect(await prisma.contactReply.count({ where: { contactMessageId: contact.id, status: 'SENT' } })).toBe(2);
    expect(sendMail).toHaveBeenCalledTimes(2);
  });

  it('conserve l’intention quand les deux écritures finales échouent et ne renvoie rien au redémarrage', async () => {
    const contact = await makeContact();
    const operationId = randomUUID();
    await prisma.$executeRaw`
      CREATE OR REPLACE FUNCTION r02_block_status_update() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'Écriture du statut indisponible pour la recette';
      END $$`;
    await prisma.$executeRaw`
      CREATE OR REPLACE TRIGGER r02_block_status_update BEFORE UPDATE OF status ON contact_replies
      FOR EACH ROW EXECUTE FUNCTION r02_block_status_update()`;
    try {
      await post(contact.id, operationId).expect(500);
    } finally {
      await prisma.$executeRaw`DROP TRIGGER r02_block_status_update ON contact_replies`;
    }
    expect(await getStatus(operationId)).toBe('PENDING');
    await prisma.contactReply.update({
      where: { id: operationId }, data: { createdAt: new Date(Date.now() - 121_000) },
    });
    await app.close();
    await start();
    const list = (await api().get(root).auth(token, { type: 'bearer' }).expect(200)).body;
    expect(list.find((row: { id: string }) => row.id === contact.id).replies)
      .toMatchObject([{ id: operationId, status: 'UNCERTAIN' }]);
    await post(contact.id, operationId).expect(200).expect(response => expect(response.body.status).toBe('UNCERTAIN'));
    await post(contact.id).expect(409);
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('classe une rupture SMTP sans confirmation comme incertaine', async () => {
    const contact = await makeContact();
    const operationId = randomUUID();
    sendMail.mockRejectedValueOnce(Object.assign(new Error('Connexion interrompue'), { code: 'ESOCKET', command: 'DATA' }));
    await post(contact.id, operationId).expect(200).expect(response => expect(response.body.status).toBe('UNCERTAIN'));
    await post(contact.id).expect(409);
    expect(sendMail).toHaveBeenCalledTimes(1);
    await resolveReply(contact.id, operationId, 'FAILED').expect(200);
    expect(await getStatus(operationId)).toBe('FAILED');
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('préserve le formulaire public, sa validation, le honeypot et les permissions', async () => {
    const sujet = `Recette formulaire ${randomUUID()}`;
    const data = { prenom: 'Alix', nom: 'Recette', email, sujet, message: 'Ceci est un message de contact de recette.', consentement: true };
    const form = (payload: object) => api().post('/api/v1/contact').set('Origin', frontOrigin).send({ ...data, ...payload });
    await form({ consentement: false }).expect(400);
    await form({ message: 'Trop bref' }).expect(400);
    await form({ site_web: 'champ rempli' }).expect(204);
    await form({}).expect(204);
    const contacts = await prisma.contactMessage.findMany({ where: { subject: sujet } });
    expect(contacts).toHaveLength(1);
    expect(contacts[0]).toMatchObject({ isRead: false, repliedAt: null });
    await api().post(`${root}/${contacts[0].id}/reply`).auth(memberToken, { type: 'bearer' })
      .send({ operationId: randomUUID(), message: text }).expect(403);
    expect(sendMail).not.toHaveBeenCalled();
  });
});
