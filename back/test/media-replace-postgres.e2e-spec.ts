import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '../generated/prisma/client.js';
import { AppModule } from '../src/app.module.js';
import { RuntimeConfig } from '../src/config/runtime.module.js';
import { configureHttp } from '../src/http.js';
import { PrismaService } from '../src/prisma/prisma.module.js';
import { testRuntimeConfig } from './support/runtime-config.js';
import { createTestSession } from './support/sessions.js';

// Aucun fichier réel : le remplacement par un média existant ne lit ni n'écrit aucun fichier.
vi.mock('node:fs/promises', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs/promises')>()),
  mkdir: vi.fn(),
  unlink: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../src/stored-file.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/stored-file.js')>()),
  openStoredFile: vi.fn(),
  readStoredFile: vi.fn(),
  writeStoredFileDurably: vi.fn(),
}));

const databaseUrl = process.env.PROJETASSOS_MEDIA_REPLACE_TEST_DATABASE_URL;
const admin = '/api/v1/admin/content';

describe.skipIf(!databaseUrl)('Remplacement d’une image par une image existante sur PostgreSQL réel (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let token: string;
  let memberToken: string;
  let memberId: string;

  const api = () => request(app.getHttpServer());
  const as = (test: request.Test, bearer = token) => test.auth(bearer, { type: 'bearer' });
  const plan = (id: string, target?: string) =>
    as(api().get(`${admin}/media/${id}/replacement${target ? `?target=${target}` : ''}`));
  const replace = (id: string, targetId: string, expectedReferences: number, bearer = token) =>
    as(api().post(`${admin}/media/${id}/replace-with`), bearer).send({ targetId, expectedReferences, confirmed: true });

  const image = (data: Partial<Prisma.MediaUncheckedCreateInput> = {}) => prisma.media.create({ data: {
    name: `image-${randomUUID()}.png`, type: 'IMAGE', format: 'PNG', path: `content/${randomUUID()}.png`, sizeBytes: 10n, altText: 'Paysage', ...data,
  } });

  /** Article avec couverture, bloc Image et carrousel ; `working` ajoute une version de travail identique. */
  function article(mediaId: string, other: string, status: 'PUBLISHED' | 'DRAFT' | 'TRASHED', working = false, title = `Article ${randomUUID()}`) {
    const version = (kind: 'WORKING' | 'PUBLISHED') => ({
      kind, title, coverMediaId: mediaId,
      blocks: { create: [
        { position: 0, type: 'IMAGE' as const, mediaId, data: { alt: 'Texte saisi dans l’article' } },
        { position: 1, type: 'PARAGRAPH' as const, data: { text: 'Texte' } },
        { position: 2, type: 'CAROUSEL' as const, slides: { create: [
          { position: 0, mediaId, alt: 'Diapositive 1' }, { position: 1, mediaId: other, alt: 'Diapositive 2' },
        ] } },
      ] },
    });
    const kinds: ('WORKING' | 'PUBLISHED')[] = status === 'DRAFT' ? ['WORKING'] : working ? ['PUBLISHED', 'WORKING'] : ['PUBLISHED'];
    return prisma.article.create({ data: {
      slug: `article-${randomUUID()}`, status, publishedAt: status === 'DRAFT' ? null : new Date(),
      versions: { create: kinds.map(version) },
    } });
  }

  async function references(mediaId: string) {
    const [row] = await prisma.$queryRaw<Record<string, number>[]>`
      SELECT (SELECT count(*) FROM article_versions WHERE cover_media_id = ${mediaId}::uuid)::int AS covers,
        (SELECT count(*) FROM article_blocks WHERE media_id = ${mediaId}::uuid)::int AS blocks,
        (SELECT count(*) FROM article_block_images WHERE media_id = ${mediaId}::uuid)::int AS slides,
        (SELECT count(*) FROM association_blocks WHERE media_id = ${mediaId}::uuid)::int AS association,
        (SELECT count(*) FROM categories WHERE visual_media_id = ${mediaId}::uuid OR default_cover_media_id = ${mediaId}::uuid)::int AS categories,
        (SELECT count(*) FROM home_banner_images WHERE media_id = ${mediaId}::uuid)::int AS banner,
        (SELECT count(*) FROM profiles WHERE avatar_media_id = ${mediaId}::uuid)::int AS avatars`;
    return row;
  }

  beforeAll(async () => {
    const database = new URL(databaseUrl!);
    if (database.pathname !== '/projetassos_media_replace_test' || database.hostname !== '127.0.0.1')
      throw new Error('Ce test exige la base PostgreSQL locale et jetable projetassos_media_replace_test.');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(RuntimeConfig)
      .useValue(testRuntimeConfig({
        databaseUrl: database,
        jwtSecret: randomBytes(32).toString('base64url'),
        apiOrigin: 'http://localhost:3000',
        frontOrigin: 'http://localhost:5173',
      }))
      .compile();
    app = module.createNestApplication();
    configureHttp(app);
    await app.init();
    prisma = app.get(PrismaService);
    const user = await prisma.user.create({ data: {
      email: `${randomUUID()}@example.test`, googleId: randomUUID(), role: 'ADMIN',
      profile: { create: { firstName: 'Admin', lastName: 'Médiathèque' } },
    } });
    token = (await createTestSession(app, user.id)).accessToken;
    const member = await prisma.user.create({ data: {
      email: `${randomUUID()}@example.test`, googleId: randomUUID(), role: 'USER',
      profile: { create: { firstName: 'Membre', lastName: 'Lecteur' } },
    } });
    memberId = member.id;
    memberToken = (await createTestSession(app, member.id)).accessToken;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('liste chaque article une seule fois avec ses versions, et distingue les références protégées', async () => {
    const source = await image();
    const other = await image();
    const both = await article(source.id, other.id, 'PUBLISHED', true, 'B — publié avec brouillon');
    const draft = await article(source.id, other.id, 'DRAFT', false, 'A — brouillon');
    const trashed = await article(source.id, other.id, 'TRASHED', false, 'C — corbeille');
    await prisma.profile.update({ where: { userId: memberId }, data: { avatarMediaId: source.id } });

    const details = (await as(api().get(`${admin}/media/${source.id}`)).expect(200)).body;
    // Plusieurs blocs et deux versions : une seule entrée par article, avec son identifiant réel.
    expect(details.usage.articles).toEqual([
      { id: draft.id, titre: 'A — brouillon', statut: 'brouillon', versions: ['travail'], brouillonEnCours: false },
      { id: both.id, titre: 'B — publié avec brouillon', statut: 'publie', versions: ['travail', 'publiee'], brouillonEnCours: true },
      { id: trashed.id, titre: 'C — corbeille', statut: 'corbeille', versions: ['publiee'], brouillonEnCours: false },
    ]);

    const preview = (await plan(source.id).expect(200)).body;
    expect(preview.replaceable.articles.map((entry: { id: string }) => entry.id)).toEqual([draft.id, both.id]);
    // Trois références (couverture, bloc Image, diapositive) par version modifiable : 1 + 2 versions.
    expect(preview.replaceableCount).toBe(9);
    expect(preview.protected).toEqual({ trashedArticles: [{ id: trashed.id, titre: 'C — corbeille' }], avatars: 1, homeBannerDuplicate: false });
    expect(preview.protectedCount).toBe(4);
    await prisma.profile.update({ where: { userId: memberId }, data: { avatarMediaId: null } });
  });

  it('remplace atomiquement les références modifiables, conserve les protégées et ne crée ni ne supprime aucun média', async () => {
    const source = await image();
    const target = await image({ altText: 'Autre paysage' });
    const other = await image();
    const published = await article(source.id, other.id, 'PUBLISHED', true);
    const trashed = await article(source.id, other.id, 'TRASHED');
    const association = await prisma.association.create({ data: { name: `Association ${randomUUID()}`, description: '',
      blocks: { create: [{ position: 0, type: 'IMAGE', mediaId: source.id, data: { alt: 'Locaux' } }] } } });
    const category = await prisma.category.create({ data: {
      name: `Catégorie ${randomUUID()}`, slug: `categorie-${randomUUID()}`, navigationGroup: 'INDEPENDENT',
      displayOrder: randomInt(1_000, 2_000_000_000), visualMediaId: source.id, defaultCoverMediaId: source.id,
    } });
    const before = { media: await prisma.media.count(), revision: (await as(api().get(`${admin}/articles/${published.id}`))).body.revision };
    const versionDates = await prisma.articleVersion.findMany({ where: { articleId: published.id }, select: { id: true, updatedAt: true } });

    const preview = (await plan(source.id, target.id).expect(200)).body;
    expect(preview.replaceableCount).toBe(6 + 1 + 2);
    // Confirmation avec un nombre périmé : refus et aucune modification.
    await replace(source.id, target.id, preview.replaceableCount + 1).expect(409);
    expect((await references(source.id)).blocks).toBe(3);

    const result = (await replace(source.id, target.id, preview.replaceableCount).expect(200)).body;
    expect(result).toMatchObject({ replaced: 9, protectedCount: 3, protected: { trashedArticles: [{ id: trashed.id }] } });
    // Les seules références restantes de la source sont celles de l'article dans la corbeille.
    expect(await references(source.id)).toEqual({ covers: 1, blocks: 1, slides: 1, association: 0, categories: 0, banner: 0, avatars: 0 });
    expect(await references(target.id)).toMatchObject({ covers: 2, blocks: 2, slides: 2, association: 1, categories: 1 });
    expect(await prisma.category.findUniqueOrThrow({ where: { id: category.id } }))
      .toMatchObject({ visualMediaId: target.id, defaultCoverMediaId: target.id });
    expect((await prisma.associationBlock.findFirstOrThrow({ where: { associationId: association.id } })).mediaId).toBe(target.id);
    // Textes alternatifs saisis dans les contenus conservés ; autre image du carrousel intacte.
    const blocks = await prisma.articleBlock.findMany({ where: { version: { articleId: published.id } }, include: { slides: { orderBy: { position: 'asc' } } } });
    expect(blocks.filter(block => block.type === 'IMAGE').map(block => block.data)).toEqual([{ alt: 'Texte saisi dans l’article' }, { alt: 'Texte saisi dans l’article' }]);
    expect(blocks.filter(block => block.type === 'CAROUSEL').map(block => block.slides.map(slide => [slide.mediaId, slide.alt])))
      .toEqual([[[target.id, 'Diapositive 1'], [other.id, 'Diapositive 2']], [[target.id, 'Diapositive 1'], [other.id, 'Diapositive 2']]]);
    // Ni doublon ni suppression ; l'image d'origine garde son fichier et ses métadonnées.
    expect(await prisma.media.count()).toBe(before.media);
    expect(await prisma.media.findUniqueOrThrow({ where: { id: source.id } })).toMatchObject({ path: source.path, updatedAt: source.updatedAt });
    // Dates de modification inchangées, mais révision modifiée : un éditeur ouvert sera averti d'un conflit.
    expect(await prisma.articleVersion.findMany({ where: { articleId: published.id }, select: { id: true, updatedAt: true } })).toEqual(versionDates);
    expect((await as(api().get(`${admin}/articles/${published.id}`))).body.revision).not.toBe(before.revision);
    // Journalisation : le média et chaque article modifié.
    expect(await prisma.activityLog.count({ where: { target: 'MEDIA', targetId: source.id, action: 'UPDATE' } })).toBe(1);
    expect(await prisma.activityLog.count({ where: { target: 'ARTICLE', targetId: published.id, description: 'Image remplacée depuis la médiathèque.' } })).toBe(1);
    expect(await prisma.activityLog.count({ where: { target: 'ARTICLE', targetId: trashed.id } })).toBe(0);
    // La protection contre la suppression d'un média utilisé reste entière.
    await as(api().delete(`${admin}/media/${source.id}`)).expect(409);
    // Une seconde demande ne trouve plus rien à modifier.
    await replace(source.id, target.id, 1).expect(409);
  });

  it('refuse le média lui-même, un média incompatible et un accès non administrateur', async () => {
    const source = await image();
    const other = await image();
    await article(source.id, other.id, 'DRAFT');
    const pdf = await prisma.media.create({ data: { name: `doc-${randomUUID()}.pdf`, type: 'PDF', format: 'PDF', path: `content/${randomUUID()}.pdf`, sizeBytes: 10n } });
    const preview = await image({ previewOfId: pdf.id });
    const avatar = await image({ path: `avatars/${randomUUID()}.webp`, format: 'WEBP' });
    await replace(source.id, source.id, 3).expect(400);
    for (const incompatible of [pdf, preview, avatar]) {
      await plan(source.id, incompatible.id).expect(400);
      await replace(source.id, incompatible.id, 3).expect(400);
    }
    await replace(pdf.id, other.id, 1).expect(404);
    await replace(source.id, other.id, 3, memberToken).expect(403);
    await as(api().get(`${admin}/media/${source.id}/replacement`), memberToken).expect(403);
    await as(api().post(`${admin}/media/${source.id}/replace-with`)).send({ targetId: other.id, expectedReferences: 3 }).expect(400);
    expect((await references(source.id)).blocks).toBe(1);
  });

  it('ne duplique pas une image déjà présente dans la bannière d’accueil', async () => {
    const source = await image();
    const target = await image();
    await prisma.homeBanner.upsert({
      where: { id: 1 },
      create: { id: 1, title: 'Bienvenue', description: 'Texte', buttonLabel: '', buttonHref: '', defaultArticleCoverId: source.id,
        images: { create: [{ mediaId: source.id, position: 0 }, { mediaId: target.id, position: 1 }] } },
      update: { defaultArticleCoverId: source.id, images: { deleteMany: {}, create: [{ mediaId: source.id, position: 0 }, { mediaId: target.id, position: 1 }] } },
    });
    const preview = (await plan(source.id, target.id).expect(200)).body;
    expect(preview).toMatchObject({ replaceableCount: 1, protectedCount: 1, protected: { homeBannerDuplicate: true }, replaceable: { homeBanner: 0, defaultArticleCover: true } });
    await replace(source.id, target.id, 1).expect(200);
    expect(await prisma.homeBanner.findUniqueOrThrow({ where: { id: 1 }, include: { images: { orderBy: { position: 'asc' } } } }))
      .toMatchObject({ defaultArticleCoverId: target.id, images: [{ mediaId: source.id }, { mediaId: target.id }] });
    await prisma.homeBanner.update({ where: { id: 1 }, data: { defaultArticleCoverId: null, images: { deleteMany: {} } } });
  });

  it('refuse en entier un remplacement lorsqu’un contenu ajoute l’image pendant l’opération', async () => {
    const source = await image();
    const target = await image();
    const other = await image();
    const first = await article(source.id, other.id, 'DRAFT');
    const preview = (await plan(source.id, target.id).expect(200)).body;
    let release!: () => void;
    let written!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const ready = new Promise<void>(resolve => { written = resolve; });
    // Enregistrement concurrent d'un autre article utilisant l'image, encore non validé : la clé étrangère
    // verrouille la source en partage et bloque le verrou exclusif pris par le remplacement.
    const held = prisma.$transaction(async tx => {
      await tx.article.create({ data: { slug: `article-${randomUUID()}`, status: 'DRAFT', versions: { create: {
        kind: 'WORKING', title: 'Concurrent', blocks: { create: [{ position: 0, type: 'IMAGE', mediaId: source.id, data: { alt: 'Concurrent' } }] },
      } } } });
      written();
      await gate;
    }, { timeout: 30_000 });
    await ready;
    const response = replace(source.id, target.id, preview.replaceableCount).then(result => result);
    for (let attempt = 0; ; attempt++) {
      const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
        SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      if (waiting) break;
      if (attempt > 200) throw new Error('Le remplacement n’a pas atteint le verrou attendu.');
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    release();
    await held;
    expect((await response).status).toBe(409);
    // Rien n'a été modifié, ni dans l'article initial ni dans le nouvel article.
    expect(await references(target.id)).toMatchObject({ covers: 0, blocks: 0, slides: 0 });
    expect((await prisma.articleVersion.findFirstOrThrow({ where: { articleId: first.id } })).coverMediaId).toBe(source.id);
    expect(await prisma.activityLog.count({ where: { target: 'MEDIA', targetId: source.id } })).toBe(0);
  });
});
