import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { RuntimeConfig } from '../src/config/runtime.module.js';
import { configureHttp } from '../src/http.js';
import { PrismaService } from '../src/prisma/prisma.module.js';

// Volume représentatif de plusieurs années d'une association : 400 articles de 8 paragraphes, servis par
// les ressources publiques découpées (liste paginée, recherche côté serveur, détail).
const isolatedUrl = process.env.PROJETASSOS_VOLUME_TEST_DATABASE_URL;
const articleCount = 400;
const names = ['Été', 'école', 'Eglise', 'Zèbre', 'abri', 'Ânes', 'Œuvre', 'zone'];

type Card = { id: string; slug: string; titre: string; extrait: string; categorieIds: string[]; tagIds: string[] };
type Page = { articles: Card[]; total: number; page: number; pages: number; limit: number; medias: unknown[] };

describe.skipIf(!isolatedUrl)('Contenu public découpé sur un volume représentatif (PostgreSQL isolé)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let categoryId: string;
  let tagId: string;
  const api = () => request(app.getHttpServer());
  const list = async (query: string) => (await api().get(`/api/v1/content/articles${query}`).expect(200)).body as Page;
  /** Toutes les pages d'une recherche, dans l'ordre servi par l'API. */
  const all = async (query: string) => {
    const cards: Card[] = [];
    for (let page = 1; ; page++) {
      const body = await list(`${query}${query ? '&' : '?'}limit=48&page=${page}`);
      cards.push(...body.articles);
      if (page >= body.pages) return cards;
    }
  };

  beforeAll(async () => {
    const databaseUrl = new URL(isolatedUrl!);
    if (databaseUrl.hostname !== '127.0.0.1' || databaseUrl.pathname !== '/projetassos_volume_test')
      throw new Error('Cette suite exige la base locale jetable projetassos_volume_test.');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(RuntimeConfig).useValue({
        databaseUrl, jwtSecret: randomBytes(32).toString('hex'),
        frontOrigin: 'http://localhost:5173', apiOrigin: 'http://localhost:3000', trustProxyIp: '127.0.0.1',
      })
      .compile();
    app = module.createNestApplication({ logger: false });
    configureHttp(app);
    await app.init();
    prisma = app.get(PrismaService);
    await cleanup();
    // Insertion SQL ensembliste : quelques secondes au lieu de milliers d'appels HTTP. Article n : publié le
    // 31/12/2024 − n jours (midi UTC), titre accentué, « Écluse » dans le texte un article sur dix,
    // catégorie un article sur trois, tag un article sur cinq.
    const [category] = await prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO categories (name, slug, display_order) VALUES ('Volume patrimoine', 'volume-patrimoine', 9000) RETURNING id`;
    const [tag] = await prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO tags (name, slug) VALUES ('volume-tag', 'volume-tag') RETURNING id`;
    categoryId = category.id;
    tagId = tag.id;
    await prisma.$transaction([
      prisma.$executeRaw`
        INSERT INTO articles (slug, status, created_at, published_at)
        SELECT 'volume-' || n, 'PUBLISHED', d, d
        FROM generate_series(1, ${articleCount}) n, LATERAL (SELECT timestamptz '2024-12-31 12:00+00' - n * interval '1 day' AS d) date`,
      prisma.$executeRaw`
        INSERT INTO article_versions (article_id, kind, title)
        SELECT id, 'PUBLISHED', (${names}::text[])[substr(slug, 8)::int % ${names.length} + 1] || ' ' || substr(slug, 8)
        FROM articles WHERE slug ~ '^volume-[0-9]+$'`,
      prisma.$executeRaw`
        INSERT INTO article_blocks (version_id, position, type, data)
        SELECT v.id, p, 'PARAGRAPH', jsonb_build_object('text', repeat('Randonnée en forêt vosgienne. ', 20)
          || CASE WHEN p = 7 AND substr(a.slug, 8)::int % 10 = 0 THEN ' Passage par l’Écluse du moulin.' ELSE '' END)
        FROM article_versions v JOIN articles a ON a.id = v.article_id, generate_series(0, 7) p
        WHERE a.slug ~ '^volume-[0-9]+$'`,
      prisma.$executeRaw`
        INSERT INTO article_categories (version_id, category_id)
        SELECT v.id, ${categoryId}::uuid FROM article_versions v JOIN articles a ON a.id = v.article_id
        WHERE a.slug ~ '^volume-[0-9]+$' AND substr(a.slug, 8)::int % 3 = 0`,
      prisma.$executeRaw`
        INSERT INTO article_tags (version_id, tag_id)
        SELECT v.id, ${tagId}::uuid FROM article_versions v JOIN articles a ON a.id = v.article_id
        WHERE a.slug ~ '^volume-[0-9]+$' AND substr(a.slug, 8)::int % 5 = 0`,
      // Cas particuliers : jour civil de Paris, date éditoriale, brouillon et version de travail non publiée.
      prisma.$executeRaw`
        INSERT INTO articles (slug, status, created_at, published_at) VALUES
          ('volume-minuit', 'PUBLISHED', '2023-12-31 23:30+00', '2023-12-31 23:30+00'),
          ('volume-editorial', 'PUBLISHED', '2024-06-15 12:00+00', '2024-06-15 12:00+00'),
          ('volume-brouillon', 'DRAFT', '2024-06-15 12:00+00', NULL),
          ('volume-modifie', 'PUBLISHED', '2024-06-15 12:00+00', '2024-06-15 12:00+00')`,
      prisma.$executeRaw`
        INSERT INTO article_versions (article_id, kind, title, editorial_date)
        SELECT id, CASE WHEN slug = 'volume-brouillon' THEN 'WORKING' ELSE 'PUBLISHED' END::article_version_kind,
          'Cas ' || slug, CASE WHEN slug = 'volume-editorial' THEN timestamptz '2022-06-01 12:00+00' END
        FROM articles WHERE slug IN ('volume-minuit', 'volume-editorial', 'volume-brouillon', 'volume-modifie')`,
      prisma.$executeRaw`
        INSERT INTO article_versions (article_id, kind, title)
        SELECT id, 'WORKING', 'Version en préparation' FROM articles WHERE slug = 'volume-modifie'`,
      prisma.$executeRaw`
        INSERT INTO article_blocks (version_id, position, type, data)
        SELECT v.id, 0, 'PARAGRAPH', jsonb_build_object('text', CASE
          WHEN a.slug = 'volume-brouillon' OR v.kind = 'WORKING' THEN 'Texte confidentiel inédit.' ELSE 'Texte public.' END)
        FROM article_versions v JOIN articles a ON a.id = v.article_id
        WHERE a.slug IN ('volume-minuit', 'volume-editorial', 'volume-brouillon', 'volume-modifie')`,
    ]);
  }, 120_000);

  async function cleanup() {
    await prisma.$executeRaw`DELETE FROM articles WHERE slug LIKE 'volume-%'`;
    await prisma.$executeRaw`DELETE FROM categories WHERE slug = 'volume-patrimoine'`;
    await prisma.$executeRaw`DELETE FROM tags WHERE slug = 'volume-tag'`;
  }

  afterAll(async () => {
    if (prisma) await cleanup();
    await app?.close();
  });

  it('pagine les seuls articles publiés, du plus récent au plus ancien, et borne la page demandée', async () => {
    const [{ published }] = await prisma.$queryRaw<{ published: number }[]>`
      SELECT count(*)::int AS published FROM articles WHERE status = 'PUBLISHED'`;
    const started = performance.now();
    const first = await api().get('/api/v1/content/articles').expect(200);
    const elapsed = performance.now() - started;
    expect(first.body).toMatchObject({ total: published, page: 1, limit: 12, pages: Math.ceil(published / 12) });
    expect(first.body.articles.map((card: Card) => card.slug).slice(0, 3)).toEqual(['volume-1', 'volume-2', 'volume-3']);
    // Une carte ne transporte ni blocs ni texte complet : extrait de 220 caractères au plus.
    expect(first.body.articles[0]).not.toHaveProperty('blocks');
    expect(first.body.articles[0].extrait).toHaveLength(220);
    const last = await list('?page=999');
    expect(last.page).toBe(last.pages);
    expect(last.articles).toHaveLength(published - (last.pages - 1) * 12);
    const cards = await all('');
    expect(cards).toHaveLength(published);
    expect(new Set(cards.map(card => card.id)).size).toBe(published);
    expect(cards.map(card => card.slug)).not.toContain('volume-brouillon');
    console.info(`Liste publique : ${(first.text.length / 1024).toFixed(1)} Kio par page de 12, ${elapsed.toFixed(0)} ms (premier appel).`);
    expect(first.text.length).toBeLessThan(20_000);
  }, 120_000);

  it('recherche dans le contenu sans distinction de casse, en respectant les accents, sans brouillon', async () => {
    expect((await list('?q=%C3%89CLUSE')).total).toBe(articleCount / 10);
    expect((await list('?q=%C3%A9cluse%20du%20moulin')).total).toBe(articleCount / 10);
    expect((await list('?q=ecluse')).total).toBe(0);
    // Plusieurs mots : expression entière, comme la recherche historique du navigateur.
    expect((await list('?q=%20for%C3%AAt%20vosgienne%20')).total).toBe(articleCount);
    expect((await list('?q=vosgienne%20for%C3%AAt')).total).toBe(0);
    // Ni brouillon ni version de travail d'un article publié.
    expect((await list('?q=confidentiel')).total).toBe(0);
    expect((await list('?q=texte%20public')).total).toBe(3);
    // Caractères spéciaux traités comme du texte : requête paramétrée, sans motif LIKE.
    for (const q of ['%', '_', "'; DROP TABLE articles; --", '\\'])
      expect((await list(`?q=${encodeURIComponent(q)}`)).total).toBe(0);
    // Catégories et tags font partie du texte recherché.
    expect((await list('?q=volume%20patrimoine')).total).toBe(133);
  }, 120_000);

  it('combine filtres, jours civils de Paris, tri par titre et pagination stable', async () => {
    expect((await list(`?cat=${categoryId}`)).total).toBe(133);
    expect((await list(`?tag=${tagId}`)).total).toBe(80);
    expect((await list(`?cat=${categoryId}&tag=${tagId}`)).total).toBe(26);
    expect((await list(`?cat=${categoryId}&q=%C3%A9cluse`)).total).toBe(13);
    expect((await list('?cat=inconnue')).total).toBe(0);
    const minuit = await list('?du=2024-01-01&au=2024-01-01');
    expect(minuit.articles.map(card => card.slug).sort()).toEqual(['volume-365', 'volume-minuit']);
    expect((await list('?annee=2022')).articles.map(card => card.slug)).toEqual(['volume-editorial']);
    expect((await list('?annee=2023')).total).toBe(articleCount - 365);
    const titles = await all(`?q=for%C3%AAt&tri=titre&ordre=croissant`);
    const expected = [...titles].sort((a, b) => a.titre.localeCompare(b.titre, 'fr') || a.id.localeCompare(b.id));
    expect(titles.map(card => card.id)).toEqual(expected.map(card => card.id));
    const reversed = await all(`?q=for%C3%AAt&tri=titre&ordre=decroissant`);
    expect(reversed.map(card => card.titre)).toEqual(titles.map(card => card.titre).toReversed());
    await api().get('/api/v1/content/articles?tri=inconnu').expect(400);
    await api().get('/api/v1/content/articles?page=0').expect(400);
    await api().get('/api/v1/content/articles?du=2024-13-01').expect(400);
  }, 120_000);

  it('sert un article publié par son slug, sans version de travail, et revalide avec ETag', async () => {
    const detail = await api().get('/api/v1/content/articles/volume-modifie').expect(200);
    expect(detail.body.article.titre).toBe('Cas volume-modifie');
    expect(JSON.stringify(detail.body)).not.toContain('confidentiel');
    await api().get('/api/v1/content/articles/volume-brouillon').expect(404);
    await api().get('/api/v1/content/articles/inexistant').expect(404);
    expect(detail.headers['cache-control']).toBe('no-cache');
    const etag = detail.headers.etag;
    expect(etag).toMatch(/^W\/"/);
    const revalidated = await api().get('/api/v1/content/articles/volume-modifie').set('If-None-Match', etag).expect(304);
    expect(revalidated.text).toBe('');
    const search = await api().get('/api/v1/content/articles?q=moulin').expect(200);
    await api().get('/api/v1/content/articles?q=moulin').set('If-None-Match', search.headers.etag).expect(304);
    await api().get('/api/v1/content/articles?q=moulin&page=2').set('If-None-Match', search.headers.etag).expect(200);
  });

  it('ne sert plus l’instantané monolithique', async () => {
    await api().get('/api/v1/content').expect(404);
  });
});
