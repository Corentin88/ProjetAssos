import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { RuntimeConfig } from '../src/config/runtime.module.js';
import { ArticlesService } from '../src/content/articles.service.js';
import { pageTextCatalog } from '../src/content/page-texts.js';
import { configureHttp } from '../src/http.js';
import { PrismaService } from '../src/prisma/prisma.module.js';
import { createTestSession } from './support/sessions.js';
import { testRuntimeConfig } from './support/runtime-config.js';

// Textes de présentation des pages publiques : valeurs par défaut, validation, permissions,
// modifications concurrentes et invalidation du contenu public. Base PostgreSQL locale et jetable.
const isolatedUrl = process.env.PROJETASSOS_PAGE_TEXTS_TEST_DATABASE_URL;
const prefix = '/api/v1';
const texts = (page: string) => `${prefix}/admin/page-texts/${page}`;
type Actor = { id: string; token: string };

const contact = {
  title: 'Écrivez-nous',
  introduction: 'Une idée d’atelier ? « Crème brûlée » et œuvres d’art 🎨\nDeuxième ligne.',
  formTitle: 'Votre message',
  coordinatesTitle: 'Où nous trouver',
};

describe.skipIf(!isolatedUrl)('Textes des pages publiques sur PostgreSQL isolé', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let adminA: Actor;
  let adminB: Actor;
  let member: Actor;
  const api = () => request(app.getHttpServer());
  const as = <T extends request.Test>(call: T, actor: Actor) => call.auth(actor.token, { type: 'bearer' });
  const read = async (page = 'CONTACT', actor = adminA) => (await as(api().get(texts(page)), actor).expect(200)).body;
  const save = (body: object, page = 'CONTACT', actor = adminA) => as(api().put(texts(page)), actor).send(body);
  const site = async () => (await api().get(`${prefix}/content/site`).expect(200)).body.pageTexts;

  async function actor(role: 'ADMIN' | 'USER'): Promise<Actor> {
    const user = await prisma.user.create({ data: {
      role, email: `${randomUUID()}@example.test`, googleId: randomUUID(),
      profile: { create: { firstName: 'Camille', lastName: 'Recette' } },
    } });
    return { id: user.id, token: (await createTestSession(app, user.id)).accessToken };
  }

  beforeAll(async () => {
    const databaseUrl = new URL(isolatedUrl!);
    if (databaseUrl.hostname !== '127.0.0.1' || databaseUrl.pathname !== '/projetassos_page_texts_test')
      throw new Error('Cette suite exige une base PostgreSQL locale et jetable projetassos_page_texts_test.');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(RuntimeConfig).useValue(testRuntimeConfig({
        databaseUrl, jwtSecret: randomBytes(32).toString('base64url'),
        frontOrigin: 'http://localhost:5173', apiOrigin: 'http://localhost:3000', avatarDirectory: 'storage/avatars',
      }))
      .compile();
    app = module.createNestApplication({ logger: false });
    configureHttp(app);
    await app.init();
    prisma = app.get(PrismaService);
    // Aucune publication programmée dans cette suite : l'ordonnanceur périodique est arrêté.
    clearInterval((app.get(ArticlesService) as unknown as { timer: NodeJS.Timeout }).timer);
    adminA = await actor('ADMIN');
    adminB = await actor('ADMIN');
    member = await actor('USER');
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    await prisma.pageText.deleteMany();
    await prisma.activityLog.deleteMany({ where: { target: 'PAGE_TEXTS' } });
  });

  it('publie les textes d’origine tant qu’aucune page n’est personnalisée', async () => {
    const pageTexts = await site();
    expect(pageTexts.CONTACT.introduction)
      .toBe('Une question sur l’adhésion, une activité ou la salle polyvalente ? Écrivez à l’association.');
    expect(pageTexts.HOME.featuredTitle).toBe('À la une');
    expect(pageTexts.NEWS.title).toBe('Actualités');
    expect(pageTexts.ASSOCIATION.coordinatesTitle).toBe('Nos coordonnées');
    for (const [page, fields] of Object.entries(pageTextCatalog))
      expect(Object.keys(pageTexts[page]).sort()).toEqual(Object.keys(fields).sort());
    const admin = await read();
    expect(admin).toMatchObject({ customized: false, updatedAt: null, texts: pageTexts.CONTACT });
    expect(admin.fields).toContainEqual({ key: 'title', fallback: 'Contact', max: 80, multiline: false, required: true });
  });

  it('enregistre les accents et l’Unicode, journalise et met à jour le contenu public sans attendre le cache', async () => {
    const before = await api().get(`${prefix}/content/site`).expect(200);
    // L'ETag inchangé donne un 304 avant l'écriture.
    await api().get(`${prefix}/content/site`).set('If-None-Match', before.headers.etag).expect(304);
    const { revision } = await read();
    const saved = await save({ texts: { ...contact, title: '  Écrivez-nous  ' }, expectedRevision: revision }).expect(200);
    expect(saved.body).toMatchObject({ customized: true, texts: contact });
    expect(saved.body.revision).not.toBe(revision);
    // Persistance, lecture publique immédiate (cache invalidé) et nouvel ETag.
    expect((await read()).texts).toEqual(contact);
    const after = await api().get(`${prefix}/content/site`).set('If-None-Match', before.headers.etag).expect(200);
    expect(after.headers.etag).not.toBe(before.headers.etag);
    expect(after.body.pageTexts.CONTACT).toEqual(contact);
    // Les autres pages gardent leurs textes d'origine.
    expect(after.body.pageTexts.ASSOCIATION.coordinatesTitle).toBe('Nos coordonnées');
    const log = await prisma.activityLog.findFirst({ where: { target: 'PAGE_TEXTS' }, orderBy: { createdAt: 'desc' } });
    expect(log).toMatchObject({ userId: adminA.id, action: 'UPDATE', description: 'Textes de la page « Contact » enregistrés.' });
  });

  it('normalise les accents décomposés en NFC', async () => {
    const { revision } = await read();
    await save({ texts: { ...contact, title: 'E\u0301crivez-nous' }, expectedRevision: revision }).expect(200);
    expect((await read()).texts.title).toBe('Écrivez-nous');
  });

  it('rétablit les textes d’origine avec la révision lue', async () => {
    const first = await read();
    const saved = (await save({ texts: contact, expectedRevision: first.revision }).expect(200)).body;
    await as(api().delete(texts('CONTACT')), adminA).query({ expectedRevision: first.revision }).expect(409);
    const restored = await as(api().delete(texts('CONTACT')), adminA).query({ expectedRevision: saved.revision }).expect(200);
    expect(restored.body).toMatchObject({ customized: false, texts: first.texts, revision: first.revision });
    expect(await prisma.pageText.count()).toBe(0);
    expect((await site()).CONTACT).toEqual(first.texts);
    expect(await prisma.activityLog.count({ where: { target: 'PAGE_TEXTS', description: { contains: 'rétablis' } } })).toBe(1);
  });

  it('ne conserve pas des textes identiques aux valeurs par défaut', async () => {
    const { revision, texts: defaults } = await read();
    const saved = await save({ texts: defaults, expectedRevision: revision }).expect(200);
    expect(saved.body.customized).toBe(false);
    expect(await prisma.pageText.count()).toBe(0);
  });

  it('refuse les longueurs, clés, types et caractères invalides sans rien modifier', async () => {
    const { revision } = await read();
    const refused = [
      { ...contact, title: 'x'.repeat(81) },
      { ...contact, introduction: 'x'.repeat(401) },
      { ...contact, title: '   ' },
      { ...contact, formTitle: 'Retour\nà la ligne' },
      { ...contact, introduction: 'Nul\u0000' },
      { ...contact, extra: 'inconnu' },
      { title: contact.title },
      { ...contact, title: 42 },
    ];
    const messages: string[] = [];
    for (const body of refused) messages.push((await save({ texts: body, expectedRevision: revision }).expect(400)).body.message);
    // Les refus métier sont expliqués à l'administrateur (ContentInputError).
    expect(messages.slice(0, 4)).toEqual(['Un texte dépasse 80 caractères.', 'Un texte dépasse 400 caractères.',
      'Les titres sont obligatoires.', 'Un texte contient un caractère non autorisé.']);
    await save({ texts: contact, expectedRevision: 'abc' }).expect(400);
    await save({ texts: contact, expectedRevision: revision, autre: true }).expect(400);
    await as(api().get(texts('INCONNUE')), adminA).expect(400);
    // Limites exactes acceptées ; une introduction facultative peut être vide.
    await save({ texts: { ...contact, title: 'é'.repeat(80), introduction: '' }, expectedRevision: revision }).expect(200);
    expect(await prisma.activityLog.count({ where: { target: 'PAGE_TEXTS' } })).toBe(1);
  });

  it('conserve tels quels les textes ressemblant à du HTML ou à du SQL', async () => {
    const { revision } = await read();
    const hostile = {
      ...contact,
      title: '<img src=x onerror=alert(1)>',
      introduction: "'); DROP TABLE page_texts; -- <script>alert('x')</script>",
    };
    await save({ texts: hostile, expectedRevision: revision }).expect(200);
    const published = await api().get(`${prefix}/content/site`).expect(200);
    expect(published.body.pageTexts.CONTACT).toEqual(hostile);
    // La réponse est du JSON : le navigateur ne l'interprète pas comme du HTML.
    expect(published.headers['content-type']).toMatch(/^application\/json/);
    expect(await prisma.pageText.count()).toBe(1);
  });

  it('réserve la lecture et l’écriture aux administrateurs et applique la protection d’origine', async () => {
    const { revision } = await read();
    await api().get(texts('CONTACT')).expect(401);
    await api().put(texts('CONTACT')).send({ texts: contact, expectedRevision: revision }).expect(401);
    await as(api().get(texts('CONTACT')), member).expect(403);
    await save({ texts: contact, expectedRevision: revision }, 'CONTACT', member).expect(403);
    await as(api().delete(texts('CONTACT')), member).query({ expectedRevision: revision }).expect(403);
    await save({ texts: contact, expectedRevision: revision }).set('Origin', 'https://malveillant.example').expect(403);
    expect(await prisma.pageText.count()).toBe(0);
    // La réponse publique ne contient que les textes, sans auteur ni date.
    expect(JSON.stringify(await site())).not.toMatch(/updatedAt|userId|revision/);
  });

  it('refuse l’écriture fondée sur une lecture périmée (deux administrateurs)', async () => {
    const lecture = await read('CONTACT', adminA);
    const lectureB = await read('CONTACT', adminB);
    await save({ texts: contact, expectedRevision: lecture.revision }).expect(200);
    await save({ texts: { ...contact, title: 'Version B' }, expectedRevision: lectureB.revision }, 'CONTACT', adminB).expect(409);
    expect((await read()).texts.title).toBe(contact.title);
  });

  it('sérialise les enregistrements simultanés : un seul aboutit', async () => {
    const { revision } = await read('NEWS');
    const variants = ['Les nouvelles', 'Le journal', 'La gazette', 'Les échos'];
    const results = await Promise.all(variants.map((title, index) =>
      save({ texts: { title, introduction: '' }, expectedRevision: revision }, 'NEWS', index % 2 ? adminB : adminA)));
    const statuses = results.map(result => result.status).sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409, 409, 409]);
    const winner = results.find(result => result.status === 200)!.body.texts.title;
    expect((await site()).NEWS.title).toBe(winner);
    expect(await prisma.activityLog.count({ where: { target: 'PAGE_TEXTS' } })).toBe(1);
  });
});
