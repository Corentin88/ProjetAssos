import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { RuntimeConfig } from '../src/config/runtime.module.js';
import { DECORATION_CLOCK } from '../src/decorations/decorations.js';
import { configureHttp } from '../src/http.js';
import { PrismaService } from '../src/prisma/prisma.module.js';
import { createTestSession } from './support/sessions.js';
import { testRuntimeConfig } from './support/runtime-config.js';

const isolatedUrl = process.env.PROJETASSOS_DECORATIONS_TEST_DATABASE_URL;
const prefix = '/api/v1';
const admin = `${prefix}/admin/decorations`;

describe.skipIf(!isolatedUrl)('Décorations événementielles sur PostgreSQL isolé', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let token: string;
  let otherAdmin: string;
  let member: string;
  // Horloge de recette : 10 décembre 2026 à midi, heure de Paris.
  let now = new Date('2026-12-10T11:00:00Z');
  const api = () => request(app.getHttpServer());
  const as = (test: request.Test, accessToken = token) => test.auth(accessToken, { type: 'bearer' });
  const create = (body: Record<string, unknown>, accessToken = token) => as(api().post(admin), accessToken).send(body);
  const update = (id: string, body: Record<string, unknown>, accessToken = token) =>
    as(api().put(`${admin}/${id}`), accessToken).send(body);
  const setState = (id: string, enabled: boolean, accessToken = token) =>
    as(api().patch(`${admin}/${id}/state`), accessToken).send({ enabled });
  const active = async () => (await api().get(`${prefix}/decorations/active`).expect(200)).body as {
    decoration: { theme: string } | null; nextChangeAt: string | null;
  };
  const once = (theme: string, startDate: string, endDate: string, extra: Record<string, unknown> = {}) => ({
    theme, mode: 'SCHEDULED', startDate, endDate, message: '', placements: ['BANNER'], animations: false, ...extra,
  });

  const immediate = (theme: string) => ({
    theme, mode: 'IMMEDIATE', message: '', placements: ['BANNER'], animations: false,
  });

  async function actor(role: 'ADMIN' | 'USER') {
    const user = await prisma.user.create({ data: {
      role, email: `${randomUUID()}@example.test`, googleId: randomUUID(),
      profile: { create: { firstName: 'Émilie', lastName: 'Arches' } },
    } });
    return (await createTestSession(app, user.id)).accessToken;
  }

  beforeAll(async () => {
    const databaseUrl = new URL(isolatedUrl!);
    if (databaseUrl.hostname !== '127.0.0.1' || databaseUrl.pathname !== '/projetassos_decorations_test')
      throw new Error('Cette suite exige une base PostgreSQL locale et jetable projetassos_decorations_test.');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(RuntimeConfig).useValue(testRuntimeConfig({
        databaseUrl, jwtSecret: randomBytes(32).toString('base64url'),
        frontOrigin: 'http://localhost:5173', apiOrigin: 'http://localhost:3000',
      }))
      .overrideProvider(DECORATION_CLOCK).useValue({ now: () => now })
      .compile();
    app = module.createNestApplication({ logger: false });
    configureHttp(app);
    await app.init();
    prisma = app.get(PrismaService);
    token = await actor('ADMIN');
    otherAdmin = await actor('ADMIN');
    member = await actor('USER');
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    now = new Date('2026-12-10T11:00:00Z');
    await prisma.decorationSchedule.deleteMany();
  });

  it('migre une table vide et n’affiche aucune décoration par défaut', async () => {
    expect(await prisma.decorationSchedule.count()).toBe(0);
    expect(await active()).toEqual({ decoration: null, nextChangeAt: null });
  });

  it('réserve l’administration aux administrateurs', async () => {
    await api().get(admin).expect(401);
    await as(api().get(admin), member).expect(403);
    await create(once('NOEL', '2026-12-24', '2026-12-26'), member).expect(403);
    await api().post(admin).send(once('NOEL', '2026-12-24', '2026-12-26')).expect(401);
    expect(await prisma.decorationSchedule.count()).toBe(0);
  });

  it('valide strictement les saisies', async () => {
    await create({ ...immediate('NOEL'), recurrence: 'EASTER' }).expect(400);
    await create({ ...immediate('NOEL'), mode: 'YEARLY' }).expect(400);
    await create(once('INCONNU', '2026-12-24', '2026-12-26')).expect(400);
    await create({ ...once('NOEL', '2026-12-24', '2026-12-26'), intensity: 'festif' }).expect(400);
    await create(once('NOEL', '2026-12-26', '2026-12-24')).expect(400);
    await create(once('NOEL', '2026-12-24', '2026-12-26', { placements: ['SIDEBAR'] })).expect(400);
    await create(once('NOEL', '2026-12-24', '2026-12-26', { message: '<script>alert(1)</script>' })).expect(400);
    await create(once('COMMEMORATION', '2026-12-24', '2026-12-26', { animations: true })).expect(400);
    expect(await prisma.decorationSchedule.count()).toBe(0);
  });

  it('active sans date de fin et bloque tout conflit avec une période future', async () => {
    const future = (await create(once('PAQUES', '2027-12-31', '2028-01-01')).expect(201)).body.id as string;
    expect((await create(immediate('NOEL')).expect(409)).body.message).toMatch(/Pâques/);
    await setState(future, false).expect(200);
    const manual = (await create(immediate('NOEL')).expect(201)).body.id as string;
    expect(await active()).toMatchObject({ decoration: { theme: 'NOEL' }, nextChangeAt: null });
    await create(once('HIVER', '2029-01-02', '2029-01-02')).expect(409);
    now = new Date('2029-01-01T12:00:00Z');
    expect((await active()).decoration?.theme).toBe('NOEL');
    await setState(manual, false).expect(200);
    expect((await active()).decoration).toBeNull();
    await create(once('HIVER', '2029-01-02', '2029-01-02')).expect(201);
    await setState(manual, true).expect(409);
    const logs = await prisma.activityLog.count({ where: { target: 'DECORATION', targetId: manual } });
    expect(logs).toBe(2);
  });

  it('programme la Galette des rois sur ses six emplacements, puis la modifie et la désactive', async () => {
    const all = ['NAVBAR', 'BANNER', 'CORNERS', 'BACKGROUND', 'FOOTER', 'LOGO'];
    const id = (await create(once('GALETTE_DES_ROIS', '2027-01-02', '2027-01-15', {
      message: 'Belle Épiphanie !', placements: all, animations: true,
    })).expect(201)).body.id as string;
    expect(await active()).toEqual({ decoration: null, nextChangeAt: '2027-01-01T23:00:00.000Z' });
    now = new Date('2027-01-06T12:00:00Z');
    expect((await active()).decoration).toEqual({
      theme: 'GALETTE_DES_ROIS', message: 'Belle Épiphanie !', placements: all, animations: true,
    });
    // Un emplacement décoché et les animations coupées sont enregistrés tels quels.
    await update(id, once('GALETTE_DES_ROIS', '2027-01-02', '2027-01-15', {
      message: 'Belle Épiphanie !', placements: all.filter(placement => placement !== 'BACKGROUND'), animations: false,
    })).expect(200);
    expect((await active()).decoration).toMatchObject({ placements: ['NAVBAR', 'BANNER', 'CORNERS', 'FOOTER', 'LOGO'], animations: false });
    await setState(id, false).expect(200);
    expect((await active()).decoration).toBeNull();
    expect((await as(api().get(admin)).expect(200)).body.schedules).toMatchObject([{ id, state: 'disabled' }]);
  });

  it('expose une configuration minimale et suit les dates de Paris', async () => {
    const { body } = await create(once('NOEL', '2026-12-10', '2026-12-12', {
      message: 'Joyeux Noël !', placements: ['NAVBAR', 'LOGO'], animations: true,
    })).expect(201);
    expect(await active()).toEqual({
      decoration: { theme: 'NOEL', message: 'Joyeux Noël !', placements: ['NAVBAR', 'LOGO'], animations: true },
      nextChangeAt: '2026-12-12T23:00:00.000Z',
    });
    now = new Date('2026-12-12T22:59:59Z');
    expect((await active()).decoration?.theme).toBe('NOEL');
    now = new Date('2026-12-12T23:00:00Z');
    expect((await active()).decoration).toBeNull();
    const list = await as(api().get(admin)).expect(200);
    expect(list.body.schedules[0]).toMatchObject({ id: body.id, state: 'finished' });
    expect(await prisma.activityLog.count({ where: { target: 'DECORATION', targetId: body.id } })).toBe(1);
  });

  it('refuse les chevauchements et accepte les périodes consécutives', async () => {
    const noel = (await create(once('NOEL', '2026-12-15', '2026-12-26')).expect(201)).body.id as string;
    const conflict = await create(once('HIVER', '2026-12-21', '2026-12-22')).expect(409);
    expect(conflict.body.message).toMatch(/Noël.*15\/12\/2026 au 26\/12\/2026/);
    await update(noel, once('NOEL', '2026-12-23', '2026-12-26')).expect(200);
    await create(once('HIVER', '2026-12-21', '2026-12-22')).expect(201);
    await create(once('NOUVEL_AN', '2026-12-31', '2027-01-02')).expect(201);
    await create(once('ETE', '2027-01-02', '2027-01-02')).expect(409);
    await create(once('PAQUES', '2028-01-01', '2028-01-01')).expect(201);
    now = new Date('2027-01-01T00:00:00Z');
    expect((await active()).decoration?.theme).toBe('NOUVEL_AN');
    now = new Date('2027-12-31T23:00:00Z');
    expect((await active()).decoration?.theme).toBe('PAQUES');
    now = new Date('2028-01-01T23:00:00Z');
    expect((await active()).decoration).toBeNull();

  });

  it('désactive, réactive avec contrôle et supprime sans toucher aux autres programmations', async () => {
    const noel = (await create(once('NOEL', '2026-12-10', '2026-12-26')).expect(201)).body.id as string;
    const autre = (await create(once('NOUVEL_AN', '2026-12-31', '2027-01-01')).expect(201)).body.id as string;
    await setState(noel, false).expect(200);
    expect((await active()).decoration).toBeNull();
    const hiver = (await create(once('HIVER', '2026-12-21', '2026-12-22')).expect(201)).body.id as string;
    expect((await setState(noel, true).expect(409)).body.message).toMatch(/Passage à l’hiver/);
    expect((await prisma.decorationSchedule.findUniqueOrThrow({ where: { id: noel } })).enabled).toBe(false);
    await as(api().delete(`${admin}/${hiver}`)).expect(204);
    await setState(noel, true).expect(200);
    expect((await active()).decoration?.theme).toBe('NOEL');
    expect((await prisma.decorationSchedule.findUniqueOrThrow({ where: { id: autre } })).startDate.toISOString())
      .toBe('2026-12-31T00:00:00.000Z');
    // Une période terminée ne peut pas être réactivée telle quelle.
    await setState(noel, false).expect(200);
    now = new Date('2027-01-05T11:00:00Z');
    expect((await setState(noel, true).expect(400)).body.message).toMatch(/terminée/);
  });

  it('sérialise les écritures concurrentes incompatibles', async () => {
    for (let round = 0; round < 5; round++) {
      await prisma.decorationSchedule.deleteMany();
      // Deux créations incompatibles par deux administrateurs.
      const created = await Promise.all([
        create(once('NOEL', '2026-12-20', '2026-12-26')),
        create(once('HIVER', '2026-12-21', '2026-12-22'), otherAdmin),
      ]);
      expect(created.map(response => response.status).sort((a, b) => a - b)).toEqual([201, 409]);
      expect(await prisma.decorationSchedule.count({ where: { enabled: true } })).toBe(1);

      // Création contre modification vers la même période.
      await prisma.decorationSchedule.deleteMany();
      const moved = (await create(once('ETE', '2027-06-20', '2027-06-21')).expect(201)).body.id as string;
      const race = await Promise.all([
        update(moved, once('ETE', '2027-07-01', '2027-07-02')),
        create(once('FETE_NATIONALE', '2027-07-01', '2027-07-14'), otherAdmin),
      ]);
      // Les deux ordres sont valides ; seul l'un des deux enregistrements doit réussir.
      expect(race.filter(response => response.status === 409)).toHaveLength(1);
      expect(race.filter(response => [200, 201].includes(response.status))).toHaveLength(1);

      // Deux modifications concurrentes vers une même période libre.
      const secondMove = (await create(once('PRINTEMPS', '2027-03-01', '2027-03-02')).expect(201)).body.id as string;
      const edits = await Promise.all([
        update(moved, once('ETE', '2028-09-01', '2028-09-02')),
        update(secondMove, once('PRINTEMPS', '2028-09-02', '2028-09-03'), otherAdmin),
      ]);
      expect(edits.map(response => response.status).sort((a, b) => a - b)).toEqual([200, 409]);

      // Deux réactivations incompatibles.
      await prisma.decorationSchedule.deleteMany();
      const first = (await create(once('AUTOMNE', '2027-09-22', '2027-09-23')).expect(201)).body.id as string;
      await setState(first, false).expect(200);
      const second = (await create(once('PRINTEMPS', '2027-09-23', '2027-09-24')).expect(201)).body.id as string;
      await setState(second, false).expect(200);
      const enabled = await Promise.all([setState(first, true), setState(second, true, otherAdmin)]);
      expect(enabled.map(response => response.status).sort((a, b) => a - b)).toEqual([200, 409]);
      expect(await prisma.decorationSchedule.count({ where: { enabled: true } })).toBe(1);
    }
  });

  it('protège l’intégrité en base, même hors du service', async () => {
    const invalid = [
      prisma.$executeRaw`INSERT INTO decoration_schedules (theme, start_date, end_date, placements) VALUES ('NOEL', '2026-12-26', '2026-12-24', ARRAY['BANNER']::decoration_placement[])`,
      prisma.$executeRaw`INSERT INTO decoration_schedules (theme, start_date, end_date, placements, animations) VALUES ('COMMEMORATION', '2026-12-24', '2026-12-24', ARRAY['BANNER']::decoration_placement[], true)`,
      prisma.$executeRaw`INSERT INTO decoration_schedules (theme, start_date, end_date, placements) VALUES ('NOEL', '2026-12-24', '2026-12-24', ARRAY[]::decoration_placement[])`,
    ];
    for (const insert of invalid) await expect(insert).rejects.toThrow();
    await prisma.decorationSchedule.create({
      data: { theme: 'NOEL', startDate: new Date('2026-12-24'), endDate: null, placements: ['BANNER'] },
    });
    await prisma.decorationSchedule.deleteMany();
    // Une transaction interrompue n'écrit rien.
    await expect(prisma.$transaction(async tx => {
      await tx.decorationSchedule.create({ data: { theme: 'NOEL', startDate: new Date('2026-12-24'), endDate: new Date('2026-12-24'), placements: ['BANNER'] } });
      throw new Error('échec simulé');
    })).rejects.toThrow('échec simulé');
    expect(await prisma.decorationSchedule.count()).toBe(0);
  });
});
