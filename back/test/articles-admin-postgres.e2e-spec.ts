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

const isolatedUrl = process.env.PROJETASSOS_ARTICLES_ADMIN_TEST_DATABASE_URL;
const prefix = '/api/v1';
const admin = `${prefix}/admin/content`;
const publishedCount = 1_000;
type Row = { id: string; titre: string };

describe.skipIf(!isolatedUrl)('Administration des articles sur PostgreSQL isolé', () => {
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
    if (databaseUrl.hostname !== '127.0.0.1' || databaseUrl.pathname !== '/projetassos_articles_admin_test')
      throw new Error('Cette suite exige une base PostgreSQL locale et jetable projetassos_articles_admin_test.');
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
    categoryId = (await category('Aquarelle de recette').expect(201)).body.id as string;
    await prisma.$transaction([
      prisma.$executeRaw`
        INSERT INTO articles (slug, status, published_at, created_at, user_id)
        SELECT 'articles-volume-' || n, 'PUBLISHED', now(), now(), ${userId}::uuid FROM generate_series(1, ${publishedCount}) n`,
      prisma.$executeRaw`
        INSERT INTO article_versions (article_id, kind, title, author_name_format)
        SELECT id, 'PUBLISHED', 'Sortie ' || split_part(slug, '-', 3), 'INITIAL'
        FROM articles WHERE slug LIKE 'articles-volume-%'`,
      prisma.$executeRaw`
        INSERT INTO article_blocks (version_id, position, type, data)
        SELECT v.id, p, 'PARAGRAPH', jsonb_build_object('text', repeat('Randonnée et vie associative. ', 20))
        FROM article_versions v JOIN articles a ON a.id = v.article_id, generate_series(0, 7) p
        WHERE a.slug LIKE 'articles-volume-%'`,
      prisma.$executeRaw`
        INSERT INTO article_categories (version_id, category_id)
        SELECT v.id, ${categoryId}::uuid FROM article_versions v JOIN articles a ON a.id = v.article_id
        WHERE a.slug IN ('articles-volume-995', 'articles-volume-996')`,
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
    const target = await prisma.article.findUniqueOrThrow({ where: { slug: 'articles-volume-995' } });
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
      slug: 'articles-programme', status: 'SCHEDULED', userId, scheduledAt: new Date('2100-01-01'),
      versions: { create: { kind: 'WORKING', title: 'Programmation' } },
    } });
    const drafted = await prisma.article.create({ data: {
      slug: 'articles-brouillon', userId, versions: { create: { kind: 'WORKING', title: 'Brouillon' } },
    } });
    await prisma.article.createMany({ data: Array.from({ length: 11 }, (_, i) => ({
      slug: `articles-corbeille-${i}`, status: 'TRASHED', userId,
    })) });
    await prisma.$executeRaw`
      INSERT INTO article_versions (article_id, kind, title)
      SELECT id, 'WORKING', slug FROM articles WHERE slug LIKE 'articles-corbeille-%'`;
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
    const published = await prisma.article.findUniqueOrThrow({ where: { slug: 'articles-volume-1' } });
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
    const folder = await prisma.mediaFolder.create({ data: { name: 'Couvertures de recette' } });
    const image = await addMedia({ folderId: folder.id });
    const next = await addMedia();
    const originalVersion = await prisma.articleVersion.findFirstOrThrow({
      where: { article: { slug: 'articles-volume-996' }, kind: 'PUBLISHED' },
    });
    await updateCategory(categoryId, 'Aquarelle de recette', image.id).expect(200);
    const snapshot = await api().get(`${prefix}/content/site`).expect(200);
    expect(snapshot.body.categories).toContainEqual(expect.objectContaining({ id: categoryId, defaultCoverMediaId: image.id }));
    const first = await api().get(`${prefix}/media/${image.id}`).expect(200);
    const refusal = await remove(image.id).expect(409);
    expect(refusal.body.message).toMatch(/utilisé/);
    const details = await as(api().get(`${admin}/media/${image.id}`)).expect(200);
    expect(details.body.usage.categoryDefaultCovers).toEqual(['Aquarelle de recette']);
    await expect(prisma.media.delete({ where: { id: image.id } })).rejects.toMatchObject({ code: 'P2003' });
    await as(api().delete(`${admin}/media-folders/${folder.id}`)).send({ confirmed: true }).expect(204);
    expect(await prisma.media.findUnique({ where: { id: image.id } })).toMatchObject({ folderId: null });
    // Une suppression groupée appelle l’endpoint une fois par média et peut réussir partiellement.
    const unused = await addMedia();
    const removed = [];
    for (const id of [image.id, unused.id]) removed.push((await remove(id)).status);
    expect(removed).toEqual([409, 204]);
    await updateCategory(categoryId, 'Aquarelle de recette', next.id).expect(200);
    await api().get(`${prefix}/media/${image.id}`).set('If-None-Match', first.headers.etag as string).expect(404);
    await api().get(`${prefix}/media/${next.id}`).expect(200);
    expect(await prisma.articleVersion.findMany({ where: { articleId: originalVersion.articleId } })).toEqual([originalVersion]);
    await updateCategory(categoryId, 'Aquarelle de recette', null).expect(200);
    await api().get(`${prefix}/media/${next.id}`).expect(404);
    expect(await prisma.media.findUnique({ where: { id: next.id } })).not.toBeNull();
    await remove(image.id).expect(204);
  });

  it('sérialise la suppression et l’ajout de la référence et conserve un média partagé après suppression de la catégorie', async () => {
    const image = await addMedia();
    const nom = 'Cible de recette';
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

  it('préserve une date éditoriale à travers les versions, la programmation et la pagination', async () => {
    const payload = { titre: 'Recette éditoriale', blocks: [{ type: 'paragraphe', text: 'Publication fictive.' }],
      coverMediaId: null, categorieIds: [categoryId], tagIds: [] };
    const create = (date?: string) => as(api().post(`${admin}/articles`)).send({ ...payload, editorialDate: date });
    const plain = (await create().expect(201)).body;
    expect(plain.publishedAt).toBe(plain.createdAt);
    expect(plain.editorialDate).toBeNull();
    await create('2026-02-29').expect(400);
    await create('2999-01-01').expect(400);
    const historical = '2013-09-19T22:00:00.000Z';
    const draft = (await create('2013-09-20').expect(201)).body;
    const id = draft.id as string;
    expect(draft).toMatchObject({ statut: 'brouillon', publishedAt: historical, editorialDate: historical });
    // Détail public par slug : absent (404) tant que l'article n'est pas publié.
    const publicArticle = async () => {
      const { slug } = await prisma.article.findUniqueOrThrow({ where: { id }, select: { slug: true } });
      const response = await api().get(`${prefix}/content/articles/${encodeURIComponent(slug)}`);
      expect([200, 404]).toContain(response.status);
      return response.status === 200 ? response.body.article as Record<string, unknown> : undefined;
    };
    expect(await publicArticle()).toBeUndefined();
    const scheduledAt = new Date(Date.now() + 60 * 60_000).toISOString();
    await as(api().post(`${admin}/articles/${id}/actions`)).send({ action: 'schedule', at: scheduledAt }).expect(200);
    const save = (date?: string | null, revision?: string) => as(api().patch(`${admin}/articles/${id}`))
      .send({ ...payload, titre: 'Recette éditoriale corrigée', editorialDate: date, expectedRevision: revision });
    const scheduled = (await save().expect(200)).body;
    expect(scheduled).toMatchObject({ statut: 'programme', programmeAt: scheduledAt, publishedAt: historical });
    expect(await publicArticle()).toBeUndefined();
    await action(id, 'cancel-schedule').expect(200);
    await action(id, 'publish').expect(200);
    const publicOriginal = await publicArticle();
    expect(publicOriginal).toMatchObject({ publishedAt: historical });
    expect(publicOriginal).not.toHaveProperty('editorialDate');
    // La carte de la liste publique porte la même date effective et se place selon elle.
    const cards = (await api().get(`${prefix}/content/articles?cat=${categoryId}&tri=date&ordre=croissant`).expect(200)).body;
    expect(cards.articles[0]).toMatchObject({ id, publishedAt: historical });
    expect((await page({ category: categoryId, limit: 20 }).expect(200)).body.articles.at(-1)).toMatchObject({ id });
    const changed = (await save('2013-09-21').expect(200)).body;
    expect(changed).toMatchObject({ publishedAt: '2013-09-20T22:00:00.000Z', publicEditorialDate: historical });
    expect(await publicArticle()).toMatchObject({ publishedAt: historical });
    const cleared = (await save(null, changed.revision as string).expect(200)).body;
    expect(cleared).toMatchObject({ publishedAt: draft.createdAt, editorialDate: null });
    await save('2013-09-21', changed.revision as string).expect(409);
    await action(id, 'publish').expect(200);
    expect(await publicArticle()).toMatchObject({ publishedAt: draft.createdAt });
  });

  it('conserve à la microseconde la date d’une archive lors d’une correction', async () => {
    const existing = await prisma.article.findUniqueOrThrow({ where: { slug: 'articles-volume-990' } });
    await prisma.$executeRaw`
      UPDATE article_versions SET editorial_date = '2011-07-14 08:15:12.123456+00'
      WHERE article_id = ${existing.id}::uuid
    `;
    const payload = { titre: 'Archive corrigée', blocks: [{ type: 'paragraphe', text: 'Texte fictif.' }],
      coverMediaId: null, categorieIds: [], tagIds: [], editorialDate: '2011-07-14' };
    await as(api().patch(`${admin}/articles/${existing.id}`)).send(payload).expect(200);
    await action(existing.id, 'publish').expect(200);
    const result = await prisma.$queryRaw<{ exact: boolean }[]>`
      SELECT editorial_date = '2011-07-14 08:15:12.123456+00' AS exact
      FROM article_versions WHERE article_id = ${existing.id}::uuid AND kind = 'PUBLISHED'
    `;
    expect(result).toEqual([{ exact: true }]);
  });

  it('sélectionne quatre mini-cartes publiques par affinité et date sur un millier d’articles', async () => {
    const related = (await category('Affinité').expect(201)).body as { id: string };
    const extra = (await category('Montagne proche').expect(201)).body as { id: string };
    const tag = await prisma.tag.create({ data: { name: 'Sentier', slug: 'sentier-9e' } });
    const image = await addMedia();
    const records = await prisma.article.findMany({
      where: { slug: { in: [981, 2, 3, 4, 5, 6, 7, 8, 999, 1000].map(n => 'articles-volume-' + n) } },
      include: { versions: { where: { kind: 'PUBLISHED' }, select: { id: true } } },
    });
    const item = (n: number) => records.find(record => record.slug === 'articles-volume-' + n)!;
    const get = (n: number) => api().get(`${prefix}/articles/${item(n).id}/suggestions`);
    const match = async (n: number, date: string, categories: string[], tags: string[]) =>
      prisma.articleVersion.update({ where: { id: item(n).versions[0].id }, data: {
        editorialDate: new Date(date),
        categories: { create: categories.map(categoryId => ({ categoryId })) },
        tags: { create: tags.map(tagId => ({ tagId })) },
      } });
    await match(981, '2015-09-20', [related.id, extra.id], [tag.id]);
    await match(2, '2015-09-21', [related.id], [tag.id]);
    await match(3, '2014-09-25', [related.id, extra.id], []);
    await match(4, '2015-09-19', [], [tag.id]);
    await match(5, '2015-09-18', [related.id], []);
    await match(6, '2015-09-18', [related.id], []);
    await prisma.articleBlock.create({ data: {
      versionId: item(2).versions[0].id, type: 'CAROUSEL', position: 8, data: {},
      slides: { create: { mediaId: image.id, alt: '', position: 0 } },
    } });
    await prisma.articleVersion.create({ data: {
      articleId: item(7).id, kind: 'WORKING', title: 'Version privée', editorialDate: new Date('2015-09-20'),
      categories: { create: [{ categoryId: related.id }, { categoryId: extra.id }] },
      tags: { create: { tagId: tag.id } },
    } });
    await prisma.article.update({ where: { id: item(8).id }, data: { status: 'TRASHED' } });
    await match(8, '2015-09-20', [related.id, extra.id], [tag.id]);
    for (const status of ['DRAFT', 'SCHEDULED'] as const) {
      const invisible = await prisma.article.create({ data: {
        slug: 'recette-suggestion-' + status, status,
        scheduledAt: status === 'SCHEDULED' ? new Date(Date.now() + 3600000) : null,
        versions: { create: { kind: 'WORKING', title: status, categories: { create: { categoryId: related.id } } } },
      } });
      expect((await api().get(`${prefix}/articles/${invisible.id}/suggestions`).expect(200)).body).toEqual({ articles: [], medias: [] });
    }
    await prisma.$executeRaw`
      INSERT INTO article_tags (version_id, tag_id)
      SELECT v.id, ${tag.id}::uuid FROM article_versions v JOIN articles a ON a.id = v.article_id
      WHERE a.slug LIKE 'articles-volume-%' AND CAST(split_part(a.slug, '-', 3) AS int) BETWEEN 9 AND 980
      AND v.kind = 'PUBLISHED'
    `;

    const started = performance.now();
    const first = await get(981).expect(200);
    const elapsed = performance.now() - started;
    const tie = [item(5).id, item(6).id].sort()[0];
    expect((first.body.articles as Row[]).map(row => row.id)).toEqual([item(2).id, item(3).id, item(4).id, tie]);
    expect(first.body.articles[0]).toMatchObject({ firstImageMediaId: image.id, categorieIds: [related.id] });
    expect(Object.keys(first.body.articles[0]).sort()).toEqual(['categorieIds', 'coverMediaId', 'firstImageMediaId', 'id', 'publishedAt', 'slug', 'titre']);
    // Les médias des mini-cartes accompagnent la réponse, sans données d'administration.
    expect(first.body.medias.map((media: { id: string }) => media.id)).toEqual([image.id]);
    expect((await get(981).expect(200)).body).toEqual(first.body);
    expect((await get(999).expect(200)).body).toEqual({ articles: [], medias: [] });
    const unique = await prisma.tag.create({ data: { name: 'Duo', slug: 'duo-9e' } });
    await match(999, '2015-09-20', [], [unique.id]);
    await match(1000, '2015-09-20', [], [unique.id]);
    expect((await get(999).expect(200)).body.articles).toMatchObject([{ id: item(1000).id }]);
    console.info(`Suggestions sur ${publishedCount} articles : ${elapsed.toFixed(1)} ms, ${Buffer.byteLength(first.text)} octets.`);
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
