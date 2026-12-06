import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Media, Prisma } from '../generated/prisma/client.js';
import { AppModule } from '../src/app.module.js';
import { RuntimeConfig } from '../src/config/runtime.module.js';
import { configureHttp } from '../src/http.js';
import { PrismaService } from '../src/prisma/prisma.module.js';
import { createTestSession } from './support/sessions.js';
import { testRuntimeConfig } from './support/runtime-config.js';

// Les fichiers sont fictifs, les références et verrous passent par PostgreSQL.
vi.mock('../src/stored-file.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../src/stored-file.js')>()),
  readStoredFile: vi.fn().mockResolvedValue(Buffer.from('Image de recette')),
}));
vi.mock('node:fs/promises', async importOriginal => ({
  ...(await importOriginal<typeof import('node:fs/promises')>()),
  unlink: vi.fn().mockResolvedValue(undefined),
}));

const isolatedUrl = process.env.PROJETASSOS_LOT8_TEST_DATABASE_URL;
const prefix = '/api/v1';
const admin = `${prefix}/admin/content`;
const publishedCount = 1_000;
type Row = { id: string; titre: string };

describe.skipIf(!isolatedUrl)('Lot 8 sur PostgreSQL isolé', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let token: string;
  let otherAdmin: string;
  let member: string;
  let userId: string;
  let categoryId: string;
  const api = () => request(app.getHttpServer());
  const as = (test: request.Test, accessToken = token) => test.auth(accessToken, { type: 'bearer' });
  const page = (query: Record<string, string | number> = {}) => as(api().get(`${admin}/articles`).query(query));
  const category = (nom: string, cover?: string | null) =>
    as(api().post(`${admin}/classification/categories`)).send({ nom, defaultCoverMediaId: cover });
  const updateCategory = (id: string, nom: string, cover: string | null, access = token) =>
    as(api().patch(`${admin}/classification/categories/${id}`).send({ nom, defaultCoverMediaId: cover }), access);
  const remove = (id: string, access = token) => as(api().delete(`${admin}/media/${id}`), access);
  const action = (id: string, name: string) => as(api().post(`${admin}/articles/${id}/actions`)).send({ action: name, confirmed: true });

  const addMedia = (data: Partial<Prisma.MediaUncheckedCreateInput> = {}): Promise<Media> =>
    prisma.media.create({ data: {
      type: 'IMAGE', format: 'PNG', name: randomUUID(), path: `content/${randomUUID()}.png`, sizeBytes: 10n, ...data,
    } });

  async function actor(role: 'ADMIN' | 'USER') {
    const user = await prisma.user.create({ data: {
      role, email: `${randomUUID()}@example.test`, googleId: randomUUID(),
      profile: { create: { firstName: 'Émilie', lastName: 'Arches' } },
    } });
    return { id: user.id, token: (await createTestSession(app, user.id)).accessToken };
  }

  beforeAll(async () => {
    const databaseUrl = new URL(isolatedUrl!);
    if (databaseUrl.hostname !== '127.0.0.1' || databaseUrl.pathname !== '/projetassos_lot8_test')
      throw new Error('Cette suite exige une base PostgreSQL locale et jetable projetassos_lot8_test.');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(RuntimeConfig).useValue(testRuntimeConfig({
        databaseUrl, jwtSecret: randomBytes(32).toString('base64url'),
        frontOrigin: 'http://localhost:5173', apiOrigin: 'http://localhost:3000',
      })).compile();
    app = module.createNestApplication({ logger: false });
    configureHttp(app);
    await app.init();
    prisma = app.get(PrismaService);
    ({ id: userId, token } = await actor('ADMIN'));
    otherAdmin = (await actor('ADMIN')).token;
    member = (await actor('USER')).token;
    categoryId = (await category('Aquarelle lot 8').expect(201)).body.id as string;
    await prisma.$transaction([
      prisma.$executeRaw`
        INSERT INTO articles (slug, status, published_at, created_at, user_id)
        SELECT 'lot8-volume-' || n, 'PUBLISHED', now(), now(), ${userId}::uuid FROM generate_series(1, ${publishedCount}) n`,
      prisma.$executeRaw`
        INSERT INTO article_versions (article_id, kind, title, author_name_format)
        SELECT id, 'PUBLISHED', 'Sortie ' || split_part(slug, '-', 3), 'INITIAL'
        FROM articles WHERE slug LIKE 'lot8-volume-%'`,
      prisma.$executeRaw`
        INSERT INTO article_blocks (version_id, position, type, data)
        SELECT v.id, p, 'PARAGRAPH', jsonb_build_object('text', repeat('Randonnée et vie associative. ', 20))
        FROM article_versions v JOIN articles a ON a.id = v.article_id, generate_series(0, 7) p
        WHERE a.slug LIKE 'lot8-volume-%'`,
      prisma.$executeRaw`
        INSERT INTO article_categories (version_id, category_id)
        SELECT v.id, ${categoryId}::uuid FROM article_versions v JOIN articles a ON a.id = v.article_id
        WHERE a.slug IN ('lot8-volume-995', 'lot8-volume-996')`,
    ]);
  }, 60_000);

  afterAll(async () => { await app?.close(); });

  it('borne les résultats, mesure le volume et garantit un ordre stable, avec tous les identifiants une seule fois', async () => {
    const start = performance.now();
    const first = await page().expect(200);
    const cold = performance.now() - start;
    expect(first.body).toMatchObject({ page: 1, limit: 20, pages: 50, total: publishedCount, totals: { publie: publishedCount } });
    expect(first.body.articles).toHaveLength(20);
    expect(first.body.articles[0]).not.toHaveProperty('blocks');
    const beforeWalk = performance.now();
    const responses = [];
    for (let number = 1; number <= 10; number++) responses.push(await page({ limit: 100, page: number }).expect(200));
    const average = (performance.now() - beforeWalk) / responses.length;
    const ids = responses.flatMap(response => (response.body.articles as Row[]).map(row => row.id));
    expect(new Set(ids).size).toBe(publishedCount);
    const expected = await prisma.article.findMany({ where: { status: 'PUBLISHED' }, orderBy: { id: 'asc' }, select: { id: true } });
    expect(ids).toEqual(expected.map(row => row.id));
    for (const limit of [10, 50]) expect((await page({ page: 2, limit }).expect(200)).body.articles).toHaveLength(limit);
    expect((await page({ page: 1_000_000 }).expect(200)).body.page).toBe(50);
    const metadata = await as(api().get(`${admin}?metadata=1`)).expect(200);
    expect(metadata.body.articles).toEqual([]);
    const legacy = await as(api().get(admin)).expect(200);
    expect(legacy.body.articles).toHaveLength(publishedCount);
    console.info(`Pagination sur ${publishedCount} articles : ${cold.toFixed(0)} ms pour 20 lignes (${(Buffer.byteLength(first.text) / 1024).toFixed(1)} Kio), ${average.toFixed(1)} ms/requête pour 100 lignes. Instantané admin historique : ${(Buffer.byteLength(legacy.text) / 1024).toFixed(0)} Kio.`);
  });

  it('filtre sur toute la liste et utilise le titre, les catégories et l’auteur de la version de travail', async () => {
    const target = await prisma.article.findUniqueOrThrow({ where: { slug: 'lot8-volume-995' } });
    const firstImage = await addMedia();
    await prisma.articleVersion.create({ data: {
      articleId: target.id, kind: 'WORKING', title: 'Nouvelle aquarelle 50%', authorNameFormat: 'FULL',
      blocks: { create: [
        { position: 0, type: 'PARAGRAPH', data: { text: 'Contenu long' } },
        { position: 1, type: 'CAROUSEL', slides: { create: { position: 0, alt: '', mediaId: firstImage.id } } },
      ] },
      categories: { create: { categoryId } },
    } });
    expect((await page({ q: 'aquarelle 50%', category: categoryId }).expect(200)).body).toMatchObject({
      total: 1, totals: { publie: publishedCount }, articles: [{ id: target.id, titre: 'Nouvelle aquarelle 50%',
        hasPendingVersion: true, firstImageMediaId: firstImage.id }],
    });
    expect((await page({ q: 'Sortie 995' }).expect(200)).body.total).toBe(0);
    expect((await page({ q: 'ÉMILIE A.', category: categoryId }).expect(200)).body.total).toBe(1);
    expect((await page({ q: 'ÉMILIE ARCHES' }).expect(200)).body.total).toBe(1);
    expect((await page({ q: 'Sortie 1000', category: categoryId }).expect(200)).body.total).toBe(0);
    expect((await page({ category: categoryId }).expect(200)).body.total).toBe(2);
    expect((await as(api().get(`${admin}/articles/${target.id}`)).expect(200)).body.blocks).toHaveLength(2);
    const options = await as(api().get(`${admin}/articles/options`)).expect(200);
    expect(options.body).toContainEqual({ id: target.id, titre: 'Sortie 995', positionCarrousel: null });
  });

  it('refuse les paramètres invalides et protège les routes de l’administration', async () => {
    const invalidQueries: Record<string, string | number>[] = [
      { page: 0 }, { page: '1.5' }, { page: '2e1' }, { page: '0x10' }, { page: ' 2' }, { page: 1_000_001 },
      { limit: 15 }, { limit: 101 }, { status: 'WRONG' }, { category: 'faux' }, { q: 'x'.repeat(256) }, { q: 'a\0b' },
    ];
    for (const query of invalidQueries) await page(query).expect(400);
    await as(api().get(`${admin}/articles?page=1&page=2`)).expect(400);
    await api().get(`${admin}/articles`).expect(401);
    await as(api().get(`${admin}/articles`), member).expect(403);
  });

  it('actualise les quatre statuts et rabat la page sur la dernière page valide après une suppression', async () => {
    const scheduled = await prisma.article.create({ data: {
      slug: 'lot8-programme', status: 'SCHEDULED', userId, scheduledAt: new Date('2100-01-01'),
      versions: { create: { kind: 'WORKING', title: 'Programmation' } },
    } });
    const drafted = await prisma.article.create({ data: {
      slug: 'lot8-brouillon', userId, versions: { create: { kind: 'WORKING', title: 'Brouillon' } },
    } });
    await prisma.article.createMany({ data: Array.from({ length: 11 }, (_, i) => ({
      slug: `lot8-corbeille-${i}`, status: 'TRASHED', userId,
    })) });
    await prisma.$executeRaw`
      INSERT INTO article_versions (article_id, kind, title)
      SELECT id, 'WORKING', slug FROM articles WHERE slug LIKE 'lot8-corbeille-%'`;
    expect((await page({ status: 'SCHEDULED' }).expect(200)).body.articles[0].id).toBe(scheduled.id);
    expect((await page({ status: 'DRAFT' }).expect(200)).body.articles[0].id).toBe(drafted.id);
    const last = await page({ status: 'TRASHED', page: 2, limit: 10 }).expect(200);
    await action(last.body.articles[0].id as string, 'delete').expect(200);
    expect((await page({ status: 'TRASHED', page: 2, limit: 10 }).expect(200)).body).toMatchObject({
      page: 1, pages: 1, total: 10, totals: { corbeille: 10, programme: 1, brouillon: 1, publie: publishedCount },
    });
    const first = await page({ status: 'TRASHED' }).expect(200);
    await action(first.body.articles[0].id as string, 'restore-draft').expect(200);
    await action(scheduled.id, 'cancel-schedule').expect(200);
    const published = await prisma.article.findUniqueOrThrow({ where: { slug: 'lot8-volume-1' } });
    await action(published.id, 'unpublish').expect(200);
    expect((await page({ status: 'DRAFT' }).expect(200)).body.totals).toEqual({
      corbeille: 9, programme: 0, brouillon: 4, publie: publishedCount - 1,
    });
  });

  it('valide les couvertures et conserve les visuels existants ainsi que les droits d’administration', async () => {
    const image = await addMedia();
    const pdf = await addMedia({ type: 'PDF', format: 'PDF', path: `content/${randomUUID()}.pdf` });
    const preview = await addMedia({ previewOfId: pdf.id });
    const avatar = await addMedia({ format: 'WEBP', path: `avatars/${randomUUID()}.webp` });
    const route = `${admin}/classification/categories`;
    const item = (await as(api().post(route)).send({ nom: 'Couture', visual: { icon: 'scissors' } }).expect(201)).body;
    expect(item).toMatchObject({ visual: { icon: 'scissors' }, defaultCoverMediaId: null });
    for (const icon of ['apple', 'audio-lines', 'clipboard-list', 'cloud-sun', 'flower-2', 'git-fork', 'letters',
      'paintbrush', 'scissors', 'target', 'tent', 'volleyball', 'person-standing']) {
      const updated = await as(api().patch(`${route}/${item.id}`)).send({ nom: 'Couture', visual: { icon } }).expect(200);
      expect(updated.body.visual).toEqual({ icon });
    }
    await as(api().patch(`${route}/${item.id}`)).send({ nom: 'Couture', visual: { icon: 'unknown' } }).expect(400);
    for (const id of [randomUUID(), pdf.id, preview.id, avatar.id])
      await updateCategory(item.id as string, 'Couture', id).expect(400);
    await api().patch(`${route}/${item.id}`).send({ nom: 'Couture', defaultCoverMediaId: image.id }).expect(401);
    await updateCategory(item.id as string, 'Couture', image.id, member).expect(403);
    await as(api().post(`${admin}/classification/tags`)).send({ nom: 'Tag', defaultCoverMediaId: image.id }).expect(400);
    const result = await updateCategory(item.id as string, 'Couture', image.id).expect(200);
    expect(result.body).toMatchObject({ visual: { icon: 'person-standing' }, defaultCoverMediaId: image.id });
    await api().get(`${prefix}/media/${image.id}`).expect(404);
    const pictogram = await addMedia();
    await as(api().patch(`${route}/${item.id}`)).send({ nom: 'Couture', visual: { mediaId: pictogram.id } }).expect(200);
    expect((await updateCategory(item.id as string, 'Couture', null).expect(200)).body).toMatchObject({
      visual: { mediaId: pictogram.id }, defaultCoverMediaId: null,
    });
    await remove(pictogram.id).expect(409);
  });

  it('publie et remplace dynamiquement une couverture, protège le fichier, puis permet de libérer la référence', async () => {
    const folder = await prisma.mediaFolder.create({ data: { name: 'Couvertures lot 8' } });
    const image = await addMedia({ folderId: folder.id });
    const next = await addMedia();
    const originalVersion = await prisma.articleVersion.findFirstOrThrow({
      where: { article: { slug: 'lot8-volume-996' }, kind: 'PUBLISHED' },
    });
    await updateCategory(categoryId, 'Aquarelle lot 8', image.id).expect(200);
    const snapshot = await api().get(`${prefix}/content`).expect(200);
    expect(snapshot.body.categories).toContainEqual(expect.objectContaining({ id: categoryId, defaultCoverMediaId: image.id }));
    const first = await api().get(`${prefix}/media/${image.id}`).expect(200);
    const refusal = await remove(image.id).expect(409);
    expect(refusal.body.message).toMatch(/utilisé/);
    const details = await as(api().get(`${admin}/media/${image.id}`)).expect(200);
    expect(details.body.usage.categoryDefaultCovers).toEqual(['Aquarelle lot 8']);
    await expect(prisma.media.delete({ where: { id: image.id } })).rejects.toMatchObject({ code: 'P2003' });
    await as(api().delete(`${admin}/media-folders/${folder.id}`)).send({ confirmed: true }).expect(204);
    expect(await prisma.media.findUnique({ where: { id: image.id } })).toMatchObject({ folderId: null });
    // Une suppression groupée appelle l’endpoint une fois par média et peut réussir partiellement.
    const unused = await addMedia();
    const removed = [];
    for (const id of [image.id, unused.id]) removed.push((await remove(id)).status);
    expect(removed).toEqual([409, 204]);
    await updateCategory(categoryId, 'Aquarelle lot 8', next.id).expect(200);
    await api().get(`${prefix}/media/${image.id}`).set('If-None-Match', first.headers.etag as string).expect(404);
    await api().get(`${prefix}/media/${next.id}`).expect(200);
    expect(await prisma.articleVersion.findMany({ where: { articleId: originalVersion.articleId } })).toEqual([originalVersion]);
    await updateCategory(categoryId, 'Aquarelle lot 8', null).expect(200);
    await api().get(`${prefix}/media/${next.id}`).expect(404);
    expect(await prisma.media.findUnique({ where: { id: next.id } })).not.toBeNull();
    await remove(image.id).expect(204);
  });

  it('sérialise la suppression et l’ajout de la référence et conserve un média partagé après suppression de la catégorie', async () => {
    const image = await addMedia();
    const nom = 'Cible lot 8';
    const item = (await category(nom).expect(201)).body;
    const [saved, removed] = await Promise.all([updateCategory(item.id as string, nom, image.id), remove(image.id, otherAdmin)]);
    expect([[200, 409], [400, 204]]).toContainEqual([saved.status, removed.status]);
    const current = await prisma.category.findUniqueOrThrow({ where: { id: item.id as string } });
    expect(current.defaultCoverMediaId).toBe(saved.status === 200 ? image.id : null);
    const shared = await addMedia();
    await updateCategory(item.id as string, nom, shared.id).expect(200);
    const second = (await category('Cible partagée', shared.id).expect(201)).body;
    await as(api().delete(`${admin}/classification/categories/${item.id}`)).send({ confirmed: true }).expect(204);
    await remove(shared.id).expect(409);
    await as(api().delete(`${admin}/classification/categories/${second.id}`)).send({ confirmed: true }).expect(204);
    expect(await prisma.media.findUnique({ where: { id: shared.id } })).not.toBeNull();
  });

  it('crée un seul brouillon et refuse un enregistrement concurrent sur une révision périmée', async () => {
    const draftId = randomUUID();
    const payload = { titre: 'Rédaction temporaire', blocks: [], coverMediaId: null, categorieIds: [], tagIds: [] };
    const create = () => as(api().post(`${admin}/articles`).send({ ...payload, draftId }));
    const first = await create().expect(201);
    expect(first.body).toMatchObject({ id: draftId, statut: 'brouillon' });
    const retry = await create().expect(201);
    expect(retry.body).toMatchObject({ id: draftId, revision: first.body.revision, alreadyCreated: true });
    expect(await prisma.articleVersion.count({ where: { articleId: draftId } })).toBe(1);

    const change = (titre: string, access: string) => as(api().patch(`${admin}/articles/${draftId}`)
      .send({ ...payload, titre, expectedRevision: first.body.revision }), access);
    const responses = await Promise.all([change('Titre A', token), change('Titre B', otherAdmin)]);
    expect(responses.map(response => response.status).sort((a, b) => a - b)).toEqual([200, 409]);
    const current = await as(api().get(`${admin}/articles/${draftId}`)).expect(200);
    expect(current.body.titre).toBe(responses.find(response => response.status === 200)!.body.titre);
    expect(current.body.revision).not.toBe(first.body.revision);
    await as(api().post(`${admin}/articles/${draftId}/actions`).send({ action: 'publish', expectedRevision: first.body.revision })).expect(409);
    expect(current.body.statut).toBe('brouillon');
    expect(await prisma.articleVersion.count({ where: { articleId: draftId } })).toBe(1);
  });
});
