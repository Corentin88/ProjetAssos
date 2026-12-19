import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import pg from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { SessionService } from '../src/auth/session.service.js';
import { RuntimeConfig } from '../src/config/runtime.module.js';
import { purgeContactMessages } from '../src/data-retention.service.js';
import { configureHttp } from '../src/http.js';
import { PrismaService } from '../src/prisma/prisma.module.js';

const { sendMail } = vi.hoisted(() => ({ sendMail: vi.fn() }));
vi.mock('nodemailer', () => ({ createTransport: () => ({ sendMail }) }));

const isolatedUrl = process.env.PROJETASSOS_CONTACT_REPLY_TEST_DATABASE_URL;
// Préparation des pannes simulées (triggers) : compte propriétaire du schéma, distinct du compte de l'API.
// Par défaut, la même connexion que l'API, pour les bases de recette à compte unique.
const fixtureUrl = process.env.PROJETASSOS_CONTACT_REPLY_FIXTURE_DATABASE_URL ?? isolatedUrl;
const faultTriggers = [
  ['fault_block_contact_update', 'contact_messages'],
  ['fault_block_status_update', 'contact_replies'],
] as const;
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
  let fixture: pg.Client;
  let fixtureCanAlterSchema = false;
  const jwtSecret = randomBytes(32).toString('hex');

  async function dropFaultTriggers() {
    for (const [name, table] of faultTriggers) {
      await fixture.query(`DROP TRIGGER IF EXISTS ${name} ON ${table}`);
      await fixture.query(`DROP FUNCTION IF EXISTS ${name}()`);
    }
  }

  /** Installe un trigger de panne limité à une ligne, exécute l'action, puis le retire dans tous les cas. */
  async function withFault(name: (typeof faultTriggers)[number][0], timing: string, rowId: string, message: string,
    action: () => Promise<unknown>) {
    if (!fixtureCanAlterSchema)
      throw new Error('Configuration de recette : PROJETASSOS_CONTACT_REPLY_FIXTURE_DATABASE_URL doit désigner le propriétaire du schéma.');
    const table = faultTriggers.find(([trigger]) => trigger === name)![1];
    // L'identifiant vient de Prisma (UUID) : son format est revérifié avant d'entrer dans le DDL.
    if (!/^[0-9a-f-]{36}$/i.test(rowId)) throw new Error('Identifiant de recette invalide.');
    await fixture.query(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF OLD.id = '${rowId}'::uuid THEN RAISE EXCEPTION '${message}'; END IF;
        RETURN NEW;
      END $$`);
    try {
      await fixture.query(`CREATE TRIGGER ${name} ${timing} ON ${table} FOR EACH ROW EXECUTE FUNCTION ${name}()`);
      await action();
    } finally {
      await dropFaultTriggers();
    }
  }

  async function start() {
    const databaseUrl = new URL(isolatedUrl!);
    if (databaseUrl.hostname !== '127.0.0.1' || databaseUrl.pathname !== '/projetassos_contact_reply_test')
      throw new Error('Cette suite exige la base locale jetable projetassos_contact_reply_test.');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(RuntimeConfig).useValue({
        databaseUrl, jwtSecret, frontOrigin, apiOrigin: 'http://localhost:3000',
        smtpUrl: new URL('smtp://127.0.0.1:9'), mailFrom: 'projetassos@example.test',
      }).compile();
    app = module.createNestApplication({ logger: false });
    configureHttp(app);
    await app.init();
    prisma = app.get(PrismaService);
  }

  beforeAll(async () => {
    const fixtureDatabase = new URL(fixtureUrl!);
    const appDatabase = new URL(isolatedUrl!);
    if (fixtureDatabase.host !== appDatabase.host || fixtureDatabase.pathname !== appDatabase.pathname)
      throw new Error('La connexion de préparation doit viser la même base jetable que l’API.');
    fixture = new pg.Client({ connectionString: fixtureUrl });
    await fixture.connect();
    fixtureCanAlterSchema = (await fixture.query<{ owner: boolean }>(
      `SELECT pg_has_role(current_user, tableowner, 'MEMBER') AS owner FROM pg_tables
       WHERE schemaname = 'public' AND tablename = 'contact_messages'`,
    )).rows[0]?.owner === true;
    // Un trigger laissé par une exécution interrompue fausserait toute la suite.
    if (fixtureCanAlterSchema) await dropFaultTriggers();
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
  afterAll(async () => {
    await app?.close();
    if (fixture) {
      if (fixtureCanAlterSchema) await dropFaultTriggers();
      await fixture.end();
    }
  });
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
    const list = (await api().get(root).auth(token, { type: 'bearer' }).expect(200)).body.messages;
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
    const contact = await makeContact('Finalisation de réponse');
    const operationId = randomUUID();
    // Seule la date de réponse de ce message échoue après l'acceptation SMTP.
    await withFault('fault_block_contact_update', 'BEFORE UPDATE OF replied_at', contact.id,
      'Échec PostgreSQL de recette après acceptation',
      () => post(contact.id, operationId).expect(200).expect(response => expect(response.body.status).toBe('UNCERTAIN')));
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
    // Les deux écritures finales du statut de cette réponse échouent.
    await withFault('fault_block_status_update', 'BEFORE UPDATE OF status', operationId,
      'Écriture du statut indisponible pour la recette', () => post(contact.id, operationId).expect(500));
    expect(await getStatus(operationId)).toBe('PENDING');
    await prisma.contactReply.update({
      where: { id: operationId }, data: { createdAt: new Date(Date.now() - 121_000) },
    });
    await app.close();
    await start();
    const list = (await api().get(root).auth(token, { type: 'bearer' }).expect(200)).body.messages;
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

  describe('conservation : 12 mois après le dernier échange', () => {
    // Instant de purge fixe : limite exacte au 15 juin 2026 12:00 UTC (même mois, sans changement d'heure).
    // Les messages des autres tests, créés à l'heure réelle, sont postérieurs à cette limite et conservés.
    const now = new Date('2027-06-15T12:00:00Z');
    const limit = new Date('2026-06-15T12:00:00Z');
    const old = new Date('2025-01-10T09:00:00Z');
    const second = 1000;
    const message = (createdAt: Date, repliedAt?: Date) => prisma.contactMessage.create({ data: {
      subject: 'Conservation de recette', message: 'Un message de contact fictif.', email, firstName: 'Alix', lastName: 'Recette',
      createdAt, repliedAt, isRead: true,
    } });
    const reply = (contactMessageId: string, status: 'PENDING' | 'SENT' | 'FAILED' | 'UNCERTAIN') => {
      const id = randomUUID();
      return prisma.contactReply.create({ data: {
        id, contactMessageId, status, requestHash: '0'.repeat(64), smtpMessageId: `<${id}@example.test>`,
      } });
    };
    const exists = (id: string) => prisma.contactMessage.count({ where: { id } }).then(count => count === 1);

    it('sans réponse : conservé jusqu’à 12 mois après la réception, supprimé à la limite', async () => {
      const atLimit = await message(limit);
      const justAfter = await message(new Date(limit.getTime() + second));
      await purgeContactMessages(prisma, now);
      expect(await exists(atLimit.id)).toBe(false);
      expect(await exists(justAfter.id)).toBe(true);
    });

    it('avec réponse : le délai court depuis la dernière réponse envoyée ; les réponses suivent', async () => {
      const answeredAtLimit = await message(old, limit);
      await reply(answeredAtLimit.id, 'SENT');
      const answeredJustAfter = await message(old, new Date(limit.getTime() + second));
      await purgeContactMessages(prisma, now);
      expect(await exists(answeredAtLimit.id)).toBe(false);
      expect(await prisma.contactReply.count({ where: { contactMessageId: answeredAtLimit.id } })).toBe(0);
      expect(await exists(answeredJustAfter.id)).toBe(true);
    });

    it('réponse en cours ou incertaine : message conservé et signalé jusqu’à la décision', async () => {
      const pending = await message(old);
      await reply(pending.id, 'PENDING');
      const uncertain = await message(old);
      const doubtful = await reply(uncertain.id, 'UNCERTAIN');
      const refused = await message(old);
      await reply(refused.id, 'FAILED');
      expect(await purgeContactMessages(prisma, now)).toBe(2);
      expect(await exists(pending.id)).toBe(true);
      expect(await exists(uncertain.id)).toBe(true);
      expect(await exists(refused.id)).toBe(false);

      // Réexamen : l'administrateur tranche l'envoi incertain, le message est supprimé au passage suivant.
      await resolveReply(uncertain.id, doubtful.id, 'FAILED').expect(200);
      expect(await purgeContactMessages(prisma, now)).toBe(1);
      expect(await exists(uncertain.id)).toBe(false);
      await prisma.contactMessage.delete({ where: { id: pending.id } });
    });

    it('envoi en cours pendant la purge : message protégé, puis conservé 12 mois après la réponse', async () => {
      const contact = await message(old);
      let accept!: (value: typeof accepted) => void;
      sendMail.mockReturnValueOnce(new Promise(resolve => { accept = resolve; }));
      const operationId = randomUUID();
      const sending = post(contact.id, operationId).then(response => response);
      await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(1));
      expect(await getStatus(operationId)).toBe('PENDING');
      expect(await purgeContactMessages(prisma, new Date())).toBe(1);
      expect(await exists(contact.id)).toBe(true);
      accept(accepted);
      expect((await sending).body.status).toBe('SENT');
      expect(await purgeContactMessages(prisma, new Date())).toBe(0);
      expect(await exists(contact.id)).toBe(true);
    });
  });
});
