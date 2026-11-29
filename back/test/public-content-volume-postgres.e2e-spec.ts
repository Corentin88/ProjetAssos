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

// Volume représentatif de plusieurs années d'une association : 400 articles de 8 paragraphes.
const isolatedUrl = process.env.PROJETASSOS_VOLUME_TEST_DATABASE_URL;
const articleCount = 400;

describe.skipIf(!isolatedUrl)('Instantané public sur un volume représentatif (PostgreSQL isolé)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());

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
    // Insertion SQL ensembliste : quelques secondes au lieu de milliers d'appels HTTP.
    await prisma.$transaction([
      prisma.$executeRaw`DELETE FROM articles WHERE slug LIKE 'volume-%'`,
      prisma.$executeRaw`
        INSERT INTO articles (slug, status, published_at)
        SELECT 'volume-' || n, 'PUBLISHED', now() - n * interval '1 day' FROM generate_series(1, ${articleCount}) n`,
      prisma.$executeRaw`
        INSERT INTO article_versions (article_id, kind, title)
        SELECT id, 'PUBLISHED', 'Sortie ' || substr(slug, 8) FROM articles WHERE slug LIKE 'volume-%'`,
      prisma.$executeRaw`
        INSERT INTO article_blocks (version_id, position, type, data)
        SELECT v.id, p, 'PARAGRAPH', jsonb_build_object('text', repeat('Randonnée en forêt vosgienne. ', 20))
        FROM article_versions v JOIN articles a ON a.id = v.article_id, generate_series(0, 7) p
        WHERE a.slug LIKE 'volume-%'`,
    ]);
  }, 120_000);

  afterAll(async () => {
    if (prisma) await prisma.$executeRaw`DELETE FROM articles WHERE slug LIKE 'volume-%'`;
    await app?.close();
  });

  it('sert l’intégralité des articles (recherche exhaustive côté navigateur) et mutualise les calculs', async () => {
    const started = performance.now();
    const first = await api().get('/api/v1/content').expect(200);
    const cold = performance.now() - started;
    const titles = first.body.articles.map((article: { titre: string }) => article.titre);
    expect(titles.filter((title: string) => title.startsWith('Sortie '))).toHaveLength(articleCount);
    // Le plus ancien article reste présent : la recherche dans les anciens articles est préservée.
    expect(titles).toContain(`Sortie ${articleCount}`);

    const burst = performance.now();
    const responses = await Promise.all(Array.from({ length: 20 }, () => api().get('/api/v1/content').expect(200)));
    const warm = (performance.now() - burst) / responses.length;
    expect(responses.every(response => response.text === first.text)).toBe(true);
    console.info(`Instantané public : ${(first.text.length / 1024).toFixed(0)} Kio, ` +
      `premier calcul ${cold.toFixed(0)} ms, ${warm.toFixed(1)} ms par requête en rafale (cache).`);
    expect(warm).toBeLessThan(cold);
  }, 120_000);
});
