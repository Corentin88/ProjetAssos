import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import pg from 'pg';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AccountLinksService } from '../src/auth/account-links.service.js';
import { opaqueToken, tokenHash } from '../src/auth/session.service.js';
import { RuntimeConfig } from '../src/config/runtime.module.js';
import { ArticlesService } from '../src/content/articles.service.js';
import { defaultStorageRoots, reconcileMedia } from '../src/content/media-reconcile.js';
import { configureHttp } from '../src/http.js';
import { writeStoredFileDurably } from '../src/stored-file.js';
import { advisoryLocks } from '../src/prisma/advisory-locks.js';
import { PrismaService } from '../src/prisma/prisma.module.js';
import { testRuntimeConfig } from './support/runtime-config.js';
import { createTestSession } from './support/sessions.js';

// Invariants ACID sur PostgreSQL isolé.
// L'API utilise le compte applicatif restreint ; la connexion de préparation (propriétaire du schéma)
// pose les barrières de verrou et les pannes simulées, sans accorder de droit supplémentaire à l'API.
const isolatedUrl = process.env.PROJETASSOS_ACID_TEST_DATABASE_URL;
const fixtureUrl = process.env.PROJETASSOS_ACID_FIXTURE_DATABASE_URL;
const admin = '/api/v1/admin';
// Mot de passe de recette généré à chaque exécution : aucune valeur figée dans le dépôt.
const password = randomBytes(24).toString('base64url');
const uuid = /^[0-9a-f-]{36}$/i;
type Actor = { id: string; token: string };

describe.skipIf(!isolatedUrl || !fixtureUrl)('Invariants ACID sur PostgreSQL isolé', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixture: pg.Client;
  let barrier: pg.Client;
  let workdir: string;
  let previousCwd: string;
  let adminA: Actor;
  let adminB: Actor;
  let member: Actor;
  let preexisting = new Set<string>();
  const api = () => request(app.getHttpServer());
  const as = <T extends request.Test>(call: T, actor: Actor) => call.auth(actor.token, { type: 'bearer' });

  beforeAll(async () => {
    for (const [name, url] of [['API', isolatedUrl!], ['préparation', fixtureUrl!]]) {
      const parsed = new URL(url);
      if (parsed.hostname !== '127.0.0.1' || parsed.pathname !== '/projetassos_acid_test')
        throw new Error(`Connexion ${name} : seule la base jetable projetassos_acid_test est acceptée.`);
    }
    fixture = new pg.Client({ connectionString: fixtureUrl });
    barrier = new pg.Client({ connectionString: fixtureUrl });
    await fixture.connect();
    await barrier.connect();
    await dropFaults();
    // Les médias sont écrits dans un volume jetable : le répertoire de travail du processus de test.
    previousCwd = process.cwd();
    workdir = await mkdtemp(join(tmpdir(), 'projetassos-acid-'));
    process.chdir(workdir);
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(RuntimeConfig).useValue(testRuntimeConfig({
        databaseUrl: new URL(isolatedUrl!), jwtSecret: randomBytes(32).toString('hex'),
        frontOrigin: 'http://localhost:5173', apiOrigin: 'http://localhost:3000', avatarDirectory: 'storage/avatars',
      }))
      .overrideProvider(AccountLinksService).useValue({ assertConfigured: vi.fn(), send: vi.fn() })
      .compile();
    app = module.createNestApplication({ logger: false });
    configureHttp(app);
    await app.init();
    prisma = app.get(PrismaService);
    preexisting = new Set((await prisma.media.findMany({ select: { id: true } })).map(row => row.id));
    // L'ordonnanceur périodique est arrêté : chaque passage est déclenché explicitement par le test.
    clearInterval((app.get(ArticlesService) as unknown as { timer: NodeJS.Timeout }).timer);
    adminA = await actor('ADMIN');
    adminB = await actor('ADMIN');
    member = await actor('USER');
  });

  afterAll(async () => {
    await app?.close();
    if (fixture) { await dropFaults(); await fixture.end(); }
    await barrier?.end();
    if (previousCwd) process.chdir(previousCwd);
    if (workdir) await rm(workdir, { recursive: true, force: true });
  });

  async function actor(role: 'ADMIN' | 'USER', withPassword = false): Promise<Actor> {
    const { hashPassword } = await import('../src/auth/auth.service.js');
    const user = await prisma.user.create({ data: {
      role, email: `${randomUUID()}@example.test`,
      ...(withPassword ? { passwordHash: await hashPassword(password) } : { googleId: randomUUID() }),
      profile: { create: { firstName: 'Camille', lastName: 'Recette' } },
    } });
    return { id: user.id, token: (await createTestSession(app, user.id)).accessToken };
  }

  const faults = ['acid_comment', 'acid_media', 'acid_version', 'acid_user', 'acid_category', 'acid_journal'] as const;
  async function dropFaults() {
    for (const [name, table] of [['acid_comment', 'comments'], ['acid_media', 'media'], ['acid_version', 'article_versions'],
      ['acid_user', 'users'], ['acid_category', 'categories'], ['acid_journal', 'activity_logs']]) {
      await fixture.query(`DROP TRIGGER IF EXISTS ${name} ON ${table}`);
      await fixture.query(`DROP FUNCTION IF EXISTS ${name}()`);
    }
  }
  /** Panne SQL simulée sur une seule ligne, retirée dans tous les cas. */
  async function withFault(name: (typeof faults)[number], table: string, when: string, action: () => Promise<unknown>) {
    await fixture.query(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF ${when} THEN RAISE EXCEPTION 'Panne de recette ACID'; END IF; RETURN NEW; END $$`);
    try {
      await fixture.query(`CREATE TRIGGER ${name} BEFORE INSERT OR UPDATE ON ${table} FOR EACH ROW EXECUTE FUNCTION ${name}()`);
      await action();
    } finally {
      await dropFaults();
    }
  }
  const quoted = (id: string) => { if (!uuid.test(id)) throw new Error('UUID invalide'); return `'${id}'::uuid`; };

  /** Barrière déterministe : verrou de ligne tenu par la connexion de préparation jusqu'à release(). */
  async function hold(sql: string) {
    await barrier.query('BEGIN');
    await barrier.query(sql);
    return { release: () => barrier.query('COMMIT') };
  }
  async function waiters(count: number) {
    // Seules comptent les sessions de cette base bloquées, directement ou en file, derrière la transaction
    // de la barrière. Un comptage global de pg_locks incluait les attentes des autres suites exécutées en
    // parallèle sur le même serveur : la barrière s'ouvrait trop tôt et l'ordre des requêtes devenait aléatoire.
    const { rows: [{ pid: barrierPid }] } = await barrier.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
    for (const start = Date.now(); Date.now() - start < 10_000;) {
      const { rows } = await fixture.query<{ n: number }>(
        `WITH RECURSIVE blocked(pid) AS (
           SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND $1 = ANY(pg_blocking_pids(pid))
           UNION
           SELECT a.pid FROM pg_stat_activity a JOIN blocked b ON b.pid = ANY(pg_blocking_pids(a.pid))
           WHERE a.datname = current_database()
         ) SELECT count(*)::int AS n FROM blocked`, [barrierPid]);
      if (rows[0].n >= count) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error(`Barrière : ${count} transaction(s) en attente attendue(s).`);
  }
  /** Lance la requête immédiatement ; supertest ne l'envoie qu'au premier then(). */
  const start = (call: request.Test) => new Promise<request.Response>((resolve, reject) => call.then(resolve, reject));

  async function publishedArticle(title: string) {
    return prisma.article.create({ data: {
      slug: randomUUID(), status: 'PUBLISHED', publishedAt: new Date(), userId: adminA.id,
      versions: { create: { kind: 'PUBLISHED', title, blocks: { create: { position: 0, type: 'PARAGRAPH', data: { text: 'Texte.' } } } } },
    } });
  }
  async function draftArticle(title: string) {
    const created = await as(api().post(`${admin}/content/articles`), adminA)
      .send({ titre: title, blocks: [{ type: 'paragraphe', text: 'Compte rendu.' }], categorieIds: [], tagIds: [], coverMediaId: null }).expect(201);
    return created.body.id as string;
  }
  const versions = (articleId: string) => prisma.articleVersion.findMany({ where: { articleId }, select: { kind: true } });
  const logs = (targetId: string, action: 'PUBLISH' | 'TRASH' | 'DELETE') => prisma.activityLog.count({ where: { targetId, action } });
  const storedFiles = async (directory: string) => readdir(join(workdir, directory)).catch(() => [] as string[]);
  const png = () => sharp({ create: { width: 8, height: 8, channels: 3, background: '#2d6a4f' } }).png().toBuffer();
  const gpx = Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Recette" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>
    <trkpt lat="48.10" lon="7.10"><ele>400</ele></trkpt><trkpt lat="48.11" lon="7.12"><ele>450</ele></trkpt></trkseg></trk></gpx>`);

  it('refuse les liens dangereux, attributs HTML et couleurs libres envoyés directement à l’API', async () => {
    const root = `${admin}/content/articles`;
    const titre = 'Payload enrichi refusé';
    const input = { titre, categorieIds: [], tagIds: [], coverMediaId: null };
    for (const segment of [
      { text: 'Lien', href: 'javascript:alert(1)' },
      { text: 'Lien', onclick: 'alert(1)' },
      { text: 'Couleur', color: '#ffeb00' },
    ]) {
      await as(api().post(root), adminA).send({ ...input,
        blocks: [{ type: 'paragraphe', format: { richText: [segment] } }],
      }).expect(400);
    }
    expect(await prisma.articleVersion.count({ where: { title: titre } })).toBe(0);
  });

  it('conserve la mise en forme à travers le brouillon, la publication, la restauration et la programmation', async () => {
    const root = `${admin}/content/articles`;
    const format = { richText: [{ text: 'Compte rendu.', marks: ['bold', 'italic'], href: '/actualites' }], alignment: 'center' };
    const colors = [
      'forest', 'brick', 'ochre', 'blue', 'navy', 'turquoise', 'orange', 'yellow', 'purple', 'pink', 'brown', 'gray',
      'neutral', 'neutral-muted',
    ];
    const list = { ordered: true, start: 4, richItems: colors.map(color => ({
      segments: [{ text: color, marks: ['sup'], color }],
    })) };
    const input = {
      titre: 'Récit enrichi', categorieIds: [], tagIds: [], coverMediaId: null,
      blocks: [{ type: 'paragraphe', format }, { type: 'liste', format: list }],
    };
    const getAdmin = async (id: string) => {
      const { body } = await as(api().get(`${admin}/content`), adminA).expect(200);
      return body.articles.find((item: { id: string }) => item.id === id);
    };
    const created = await as(api().post(root), adminA).send(input).expect(201);
    const articleId = created.body.id as string;
    const path = `${root}/${articleId}`;
    const action = (action: string, extra = {}) => as(api().post(`${path}/actions`), adminA).send({ action, ...extra }).expect(200);
    expect(created.body.blocks).toMatchObject([{ text: 'Compte rendu.', format }, { items: colors, format: list }]);
    expect((await prisma.articleBlock.findFirstOrThrow({ where: { position: 0, version: { articleId } } })).data)
      .toEqual({ format });
    await action('publish');

    const changed = { ...input, blocks: [{ type: 'paragraphe', format: { richText: [{ text: 'Version de travail', marks: ['strike'] }] } }] };
    const edited = await as(api().patch(path), adminA).send(changed).expect(200);
    expect(edited.body.blocks[0].text).toBe('Version de travail');
    expect(edited.body.publicSnapshot[0].format).toEqual(format);
    const publicArticle = (await api().get(`/api/v1/content/articles/${created.body.slug}`).expect(200)).body.article;
    expect(publicArticle.blocks).toHaveLength(2);
    expect(publicArticle.blocks[0].format).toEqual(format);
    expect(publicArticle.blocks[1].format).toEqual(list);

    await action('discard-work', { confirmed: true });
    await action('trash');
    const restored = await action('restore-published');
    expect(restored.body.blocks[0].format).toEqual(format);
    expect((await getAdmin(articleId)).blocks[1].format).toEqual(list);

    const legacy = await draftArticle('Ancien brouillon');
    const legacyPath = `${root}/${legacy}`;
    expect((await getAdmin(legacy)).blocks[0]).toMatchObject({ text: 'Compte rendu.' });
    const enriched = await as(api().patch(legacyPath), adminA).send(input).expect(200);
    expect(enriched.body.blocks[0]).toMatchObject({ text: 'Compte rendu.', format });
    await as(api().post(`${legacyPath}/actions`), adminA)
      .send({ action: 'schedule', at: new Date(Date.now() + 60000).toISOString() }).expect(200);
    await fixture.query("UPDATE articles SET scheduled_at = now() - interval '1 second' WHERE id = $1", [legacy]);
    await (app.get(ArticlesService) as unknown as { publishDue(): Promise<void> }).publishDue();
    expect(await getAdmin(legacy)).toMatchObject({ statut: 'publie', blocks: [{ format }, { format: list }] });
  });

  it('met à jour immédiatement les ressources publiques après publication, modification, dépublication et suppression', async () => {
    const root = `${admin}/content/articles`;
    // Photographie de 800 × 400 : assez large pour produire les déclinaisons de 360 et 768 pixels.
    const wide = await sharp({ create: { width: 800, height: 400, channels: 3, background: '#2d6a4f' } }).png().toBuffer();
    const photo = (await as(api().post(`${admin}/content/media`), adminA)
      .attach('image', wide, 'lavoir.png').field('nom', `Lavoir ${randomUUID()}`).field('alt', 'Lavoir').expect(201)).body as { id: string };
    const image = () => api().get(`/api/v1/media/${photo.id}`);
    const variant = (width: number | string) => api().get(`/api/v1/media/${photo.id}/variants/${width}`)
      .buffer(true).parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => done(null, Buffer.concat(chunks)));
      });
    const [{ path: photoPath }] = (await fixture.query('SELECT path FROM media WHERE id = $1', [photo.id])).rows as { path: string }[];
    const variantFiles = async () => (await readdir('storage/content-variants').catch(() => [] as string[]))
      .filter(name => name.startsWith(photoPath.slice('content/'.length, -'.png'.length)));
    const input = (text: string) => ({
      titre: 'Annonce éphémère', categorieIds: [], tagIds: [], coverMediaId: null,
      blocks: [{ type: 'paragraphe', text }, { type: 'image', mediaId: photo.id, alt: 'Lavoir' }],
    });
    const created = await as(api().post(root), adminA).send(input('Marché de printemps au lavoir.')).expect(201);
    const { id, slug } = created.body as { id: string; slug: string };
    const action = (name: string, extra = {}) => as(api().post(`${root}/${id}/actions`), adminA).send({ action: name, ...extra }).expect(200);
    const found = async (q: string) => (await api().get(`/api/v1/content/articles?q=${encodeURIComponent(q)}`).expect(200))
      .body.articles.map((card: { id: string }) => card.id);
    const detail = () => api().get(`/api/v1/content/articles/${slug}`);
    // Brouillon : ni dans la liste, ni par son adresse, ni dans les données communes.
    expect(await found('marché de printemps')).toEqual([]);
    await detail().expect(404);
    await image().expect(404);
    // Déclinaison d'une image non publiée : refusée sans aucune conversion.
    await variant(360).expect(404);
    expect(await variantFiles()).toEqual([]);
    await action('publish');
    expect(await found('MARCHÉ DE PRINTEMPS')).toEqual([id]);
    const first = await detail().expect(200);
    expect(first.headers['cache-control']).toBe('no-cache');
    expect(first.body.medias.map((media: { id: string }) => media.id)).toEqual([photo.id]);
    // Dimensions réelles transmises au navigateur (réservation de la place, choix de la déclinaison).
    expect(first.body.medias[0]).toMatchObject({ largeur: 800, hauteur: 400 });
    const small = await variant(360).expect(200).expect('Content-Type', 'image/webp').expect('Cache-Control', 'no-cache');
    expect(await sharp(small.body as Buffer).metadata()).toMatchObject({ format: 'webp', width: 360, height: 180 });
    await variant(360).set('If-None-Match', small.headers.etag).expect(304);
    // Original plus étroit que la largeur demandée : jamais agrandi, seulement réencodé à sa largeur.
    const full = await variant(1200).expect(200).expect('Content-Type', 'image/webp');
    expect(await sharp(full.body as Buffer).metadata()).toMatchObject({ width: 800, height: 400 });
    for (const width of ['500', '0360', '360.0', 'abc']) await variant(width).expect(404);
    expect(await variantFiles()).toHaveLength(2);
    await detail().set('If-None-Match', first.headers.etag).expect(304);
    // Réponse indépendante de la session : un administrateur connecté reçoit exactement la même réponse publique.
    const authenticated = await as(detail(), adminA).expect(200);
    expect(authenticated.headers.etag).toBe(first.headers.etag);
    expect(authenticated.text).toBe(first.text);
    const published = await image().expect(200);
    // Version de travail : le public garde la version publiée (même ETag) jusqu'à la nouvelle publication.
    await as(api().patch(`${root}/${id}`), adminA).send(input('Marché d’automne au lavoir.')).expect(200);
    await detail().set('If-None-Match', first.headers.etag).expect(304);
    expect(await found('automne')).toEqual([]);
    await action('publish');
    const second = await detail().set('If-None-Match', first.headers.etag).expect(200);
    expect(second.body.article.blocks[0].text).toBe('Marché d’automne au lavoir.');
    expect(await found('automne')).toEqual([id]);
    expect(await found('printemps')).toEqual([]);
    await action('unpublish');
    expect(await found('automne')).toEqual([]);
    await detail().expect(404);
    // Média redevenu privé : l'ancien identifiant public et son ETag ne donnent plus rien (ni 200 ni 304),
    // y compris par l'adresse d'une déclinaison déjà générée.
    await image().set('If-None-Match', published.headers.etag).expect(404);
    await variant(360).set('If-None-Match', small.headers.etag).expect(404);
    await variant(360).expect(404);
    await action('publish');
    await detail().expect(200);
    await action('trash');
    await detail().expect(404);
    await action('delete', { confirmed: true });
    expect(await found('automne')).toEqual([]);
    await detail().expect(404);
    await image().expect(404);
    await variant(360).expect(404);
    // Suppression définitive du média : ses déclinaisons sont supprimées avec l'original.
    await as(api().delete(`${admin}/content/media/${photo.id}`), adminA).expect(204);
    expect(await variantFiles()).toEqual([]);
  });

  describe('Commentaires', () => {
    async function commentWithHistory(articleId: string) {
      const created = await as(api().post(`/api/v1/articles/${articleId}/comments`), member).send({ contenu: 'Version 1' }).expect(201);
      await as(api().patch(`/api/v1/comments/${created.body.id}`), member).send({ contenu: 'Version 2' }).expect(204);
      await as(api().patch(`/api/v1/comments/${created.body.id}`), member).send({ contenu: 'Version 3' }).expect(204);
      expect(await prisma.commentEdit.count({ where: { commentId: created.body.id } })).toBe(2);
      return created.body.id as string;
    }

    it('ACID-001 : la suppression par l’auteur efface aussi tout l’historique, en préservant les réponses', async () => {
      const article = await publishedArticle('Commentaires');
      const id = await commentWithHistory(article.id);
      const reply = await as(api().post(`/api/v1/articles/${article.id}/comments`), adminA).send({ contenu: 'Réponse', parentId: id }).expect(201);
      await as(api().delete(`/api/v1/comments/${id}`), adminA).expect(403);
      await as(api().delete(`/api/v1/comments/${id}`), member).expect(204);
      expect(await prisma.comment.findUnique({ where: { id } })).toMatchObject({ status: 'DELETED_BY_AUTHOR', content: null, userId: null });
      expect(await prisma.commentEdit.count({ where: { commentId: id } })).toBe(0);
      expect(await prisma.comment.findUnique({ where: { id: reply.body.id } })).toMatchObject({ status: 'PUBLISHED', content: 'Réponse', parentId: id });
      const listing = (await as(api().get(`${admin}/comments?article=${article.id}`), adminA).expect(200)).body.comments as { id: string; history: unknown[] }[];
      const entry = listing.find(item => item.id === id);
      expect(entry?.history).toEqual([]);
      expect(JSON.stringify(entry)).not.toMatch(/Version [123]/);
    });

    it('ACID-001 : une transaction échouée conserve le commentaire et son historique', async () => {
      const article = await publishedArticle('Commentaire en panne');
      const id = await commentWithHistory(article.id);
      await withFault('acid_comment', 'comments', `NEW.id = ${quoted(id)} AND NEW.status = 'DELETED_BY_AUTHOR'`,
        () => as(api().delete(`/api/v1/comments/${id}`), member).expect(500));
      expect(await prisma.comment.findUnique({ where: { id } })).toMatchObject({ status: 'PUBLISHED', content: 'Version 3', userId: member.id });
      expect(await prisma.commentEdit.count({ where: { commentId: id } })).toBe(2);
    });

    it('ACID-003 : la suppression du compte conserve le texte et anonymise l’attribution', async () => {
      const article = await publishedArticle('Compte supprimé');
      const leaving = await actor('USER');
      const created = await as(api().post(`/api/v1/articles/${article.id}/comments`), leaving).send({ contenu: 'Texte conservé' }).expect(201);
      await as(api().delete('/api/v1/users/me'), leaving).send({ confirmed: true }).expect(204);
      expect(await prisma.user.findUnique({ where: { id: leaving.id } })).toBeNull();
      expect(await prisma.comment.findUnique({ where: { id: created.body.id } })).toMatchObject({ status: 'PUBLISHED', content: 'Texte conservé', userId: null });
      const thread = (await api().get(`/api/v1/articles/${article.id}/comments`).expect(200)).body as { id: string; auteurLabel: string }[];
      expect(thread.find(entry => entry.id === created.body.id)?.auteurLabel).toBe('Utilisateur supprimé');
    });

    it('deux modérations simultanées : un seul dossier, une notification, une trace', async () => {
      const article = await publishedArticle('Modération');
      const created = await as(api().post(`/api/v1/articles/${article.id}/comments`), member).send({ contenu: 'À modérer' }).expect(201);
      const id = created.body.id as string;
      const lock = await hold(`SELECT id FROM comments WHERE id = ${quoted(id)} FOR UPDATE`);
      const first = start(as(api().post(`${admin}/comments/${id}/moderation`), adminA).send({ motif: 'SPAM' }));
      await waiters(1);
      const second = start(as(api().post(`${admin}/comments/${id}/moderation`), adminB).send({ motif: 'OFF_TOPIC' }));
      await waiters(2);
      await lock.release();
      expect([(await first).status, (await second).status].sort((a, b) => a - b)).toEqual([204, 409]);
      expect(await prisma.commentModeration.count({ where: { commentId: id } })).toBe(1);
      expect(await prisma.notification.count({ where: { userId: member.id, articleId: article.id, type: 'MODERATION' } })).toBe(1);
      expect(await logs(id, 'DELETE')).toBe(1);
    });
  });

  describe('Articles', () => {
    it('deux publications simultanées : une seule version publique et une seule trace', async () => {
      const id = await draftArticle('Double publication');
      const lock = await hold(`SELECT id FROM articles WHERE id = ${quoted(id)} FOR UPDATE`);
      const first = start(as(api().post(`${admin}/content/articles/${id}/actions`), adminA).send({ action: 'publish' }));
      await waiters(1);
      const second = start(as(api().post(`${admin}/content/articles/${id}/actions`), adminB).send({ action: 'publish' }));
      await waiters(2);
      await lock.release();
      expect([(await first).status, (await second).status].sort((a, b) => a - b)).toEqual([200, 409]);
      expect(await versions(id)).toEqual([{ kind: 'PUBLISHED' }]);
      expect(await logs(id, 'PUBLISH')).toBe(1);
    });

    async function scheduled(title: string, at: Date) {
      const id = await draftArticle(title);
      await prisma.article.update({ where: { id }, data: { status: 'SCHEDULED', scheduledAt: at } });
      return id;
    }
    const runScheduler = () => (app.get(ArticlesService) as unknown as { publishDue(): Promise<void> }).publishDue();

    it('publication programmée contre mise en corbeille : l’ordonnanceur ignore la ligne verrouillée', async () => {
      const id = await scheduled('Programmé puis corbeille', new Date(Date.now() - 60_000));
      const lock = await hold(`SELECT id FROM articles WHERE id = ${quoted(id)} FOR UPDATE`);
      const trash = start(as(api().post(`${admin}/content/articles/${id}/actions`), adminA).send({ action: 'trash', confirmed: true }));
      await waiters(1);
      await runScheduler();
      await lock.release();
      expect((await trash).status).toBe(200);
      await runScheduler();
      expect(await prisma.article.findUnique({ where: { id } })).toMatchObject({ status: 'TRASHED', publishedAt: null });
      expect(await versions(id)).toEqual([{ kind: 'WORKING' }]);
      expect(await logs(id, 'PUBLISH')).toBe(0);
    });

    it('pas de publication prématurée, échec temporaire puis reprise sans doublon', async () => {
      const future = await scheduled('Programmé plus tard', new Date(Date.now() + 3_600_000));
      const due = await scheduled('Programmé échu', new Date(Date.now() - 60_000));
      await withFault('acid_version', 'article_versions', `OLD.article_id = ${quoted(due)}`, async () => {
        await runScheduler();
        await runScheduler();
        expect(await prisma.article.findUnique({ where: { id: due } })).toMatchObject({ status: 'SCHEDULED' });
        expect(await versions(due)).toEqual([{ kind: 'WORKING' }]);
      });
      await runScheduler();
      await runScheduler();
      expect(await prisma.article.findUnique({ where: { id: due } })).toMatchObject({ status: 'PUBLISHED', scheduledAt: null });
      expect(await versions(due)).toEqual([{ kind: 'PUBLISHED' }]);
      expect(await logs(due, 'PUBLISH')).toBe(1);
      expect(await prisma.article.findUnique({ where: { id: future } })).toMatchObject({ status: 'SCHEDULED' });
    });

    it('carrousel modifié en concurrence : l’état final est exactement l’une des deux sélections', async () => {
      const [a, b, c] = await Promise.all(['Une A', 'Une B', 'Une C'].map(publishedArticle));
      const lock = await hold(`SELECT 1 FROM pg_advisory_xact_lock(${advisoryLocks.carouselSelection})`);
      const first = start(as(api().patch(`${admin}/content/carousel`), adminA).send({ articleIds: [a.id, b.id] }));
      const second = start(as(api().patch(`${admin}/content/carousel`), adminB).send({ articleIds: [c.id] }));
      await waiters(2);
      await lock.release();
      expect([(await first).status, (await second).status]).toEqual([204, 204]);
      const selected = await prisma.article.findMany({
        where: { carouselPosition: { not: null } }, orderBy: { carouselPosition: 'asc' }, select: { id: true, carouselPosition: true },
      });
      expect([[{ id: a.id, carouselPosition: 1 }, { id: b.id, carouselPosition: 2 }], [{ id: c.id, carouselPosition: 1 }]]).toContainEqual(selected);
    });
  });

  describe('Verrous consultatifs et classements (SOLID-002, SOLID-006)', () => {
    const classify = (kind: 'categories' | 'tags', nom: string, actor = adminA) =>
      as(api().post(`${admin}/content/classification/${kind}`), actor).send({ nom });

    it('les classements ne sont plus bloqués par la page Association ni par le bandeau d’accueil', async () => {
      for (const [lock, kind] of [['associationPage', 'categories'], ['homeBanner', 'tags']] as const) {
        const held = await hold(`SELECT pg_advisory_xact_lock(${advisoryLocks[lock]})`);
        try {
          await classify(kind, `Indépendant ${randomUUID()}`).expect(201);
        } finally {
          await held.release();
        }
      }
    });

    it('la durée des articles à la une attend toujours le verrou du bandeau (partage volontaire)', async () => {
      const held = await hold(`SELECT pg_advisory_xact_lock(${advisoryLocks.homeBanner})`);
      const carousel = start(as(api().patch(`${admin}/content/carousel`), adminA).send({ articleIds: [], displaySeconds: 9 }));
      await waiters(1);
      await held.release();
      expect((await carousel).status).toBe(204);
      expect(await prisma.homeBanner.findUniqueOrThrow({ where: { id: 1 } })).toMatchObject({ featuredSeconds: 9 });
    });

    it.each(['categories', 'tags'] as const)('deux créations simultanées d’un même libellé (%s) : une seule réussit', async (kind) => {
      const name = `Libellé ${randomUUID()}`;
      const lock = await hold(`SELECT pg_advisory_xact_lock(${advisoryLocks[kind === 'categories' ? 'categoryNames' : 'tagNames']})`);
      const first = start(classify(kind, name));
      const second = start(classify(kind, name.toUpperCase(), adminB));
      await waiters(2);
      await lock.release();
      expect([(await first).status, (await second).status].sort((a, b) => a - b)).toEqual([201, 409]);
      const where = { name: { equals: name, mode: 'insensitive' as const } };
      expect(kind === 'categories' ? await prisma.category.count({ where }) : await prisma.tag.count({ where })).toBe(1);
    });

    it('deux suppressions simultanées d’une catégorie : une suppression, une trace, l’autre en 404', async () => {
      const created = await classify('categories', `À supprimer ${randomUUID()}`).expect(201);
      const id = created.body.id as string;
      const lock = await hold(`SELECT id FROM categories WHERE id = ${quoted(id)} FOR UPDATE`);
      const remove = (actor: Actor) => start(as(api().delete(`${admin}/content/classification/categories/${id}`), actor).send({ confirmed: true }));
      const first = remove(adminA);
      await waiters(1);
      const second = remove(adminB);
      await waiters(2);
      await lock.release();
      expect([(await first).status, (await second).status].sort((a, b) => a - b)).toEqual([204, 404]);
      expect(await prisma.category.findUnique({ where: { id } })).toBeNull();
      expect(await prisma.activityLog.count({ where: { targetId: id, action: 'DELETE' } })).toBe(1);
    });
  });

  describe('Organisation des catégories', () => {
    const url = `${admin}/content/classification`;
    const groups = ['SECTIONS', 'ARCHIVES', 'INDEPENDENT'] as const;
    type Group = typeof groups[number];
    type Arrangement = Record<Group, string[]> & { expectedRevision: string };
    const organize = (arrangement: object, actor = adminA) =>
      as(api().patch(`${url}/category-organization`), actor).send(arrangement);
    async function create(navigationGroup?: Group) {
      const { body } = await as(api().post(`${url}/categories`), adminA)
        .send({ nom: `Catégorie ${randomUUID()}`, navigationGroup }).expect(201);
      return body as { id: string; nom: string; navigationGroup: Group; displayOrder: number };
    }
    async function snapshot(): Promise<Arrangement> {
      const { body } = await as(api().get(`${admin}/content?metadata=1`), adminA).expect(200);
      const rows = body.categories as { id: string; navigationGroup: Group; displayOrder: number }[];
      const ids = (group: Group) => rows.filter(row => row.navigationGroup === group)
        .sort((a, b) => a.displayOrder - b.displayOrder).map(row => row.id);
      return { expectedRevision: body.categoryOrganizationRevision, SECTIONS: ids('SECTIONS'),
        ARCHIVES: ids('ARCHIVES'), INDEPENDENT: ids('INDEPENDENT') };
    }
    function reverse(arrangement: Arrangement, group: Group): Arrangement {
      return { ...arrangement, [group]: [...arrangement[group]].reverse() };
    }

    it('ajoute en fin de groupe, expose les positions, puis déplace et supprime en conservant les articles', async () => {
      const section = await create();
      const archive = await create('ARCHIVES');
      const club = await create('INDEPENDENT');
      const events = await create('INDEPENDENT');
      expect(section.navigationGroup).toBe('SECTIONS');
      expect(archive.navigationGroup).toBe('ARCHIVES');
      expect(events.displayOrder).toBe(club.displayOrder + 1);
      const article = await publishedArticle('Article à conserver dans les archives');
      await prisma.articleVersion.updateMany({ where: { articleId: article.id }, data: { editorialDate: new Date('2024-01-15') } });
      const version = await prisma.articleVersion.findFirstOrThrow({ where: { articleId: article.id } });
      await prisma.articleCategory.create({ data: { versionId: version.id, categoryId: section.id } });
      // L'instantané public a déjà pu être mis en cache par d'autres scénarios.
      const current = await snapshot();
      const reordered = reverse(current, 'INDEPENDENT');
      reordered.SECTIONS = reordered.SECTIONS.filter(id => id !== section.id);
      reordered.ARCHIVES = [section.id, ...reordered.ARCHIVES];
      await organize(reordered).expect(204);
      const published = await api().get('/api/v1/content/site').expect(200);
      expect(published.body).not.toHaveProperty('categoryOrganizationRevision');
      expect(published.body.categories).toContainEqual(expect.objectContaining({ id: section.id, navigationGroup: 'ARCHIVES', displayOrder: 0 }));
      expect(published.body.usedCategoryIds).toContain(section.id);
      const filtered = await api().get(`/api/v1/content/articles?cat=${section.id}`).expect(200);
      const visible = (filtered.body.articles as { id: string }[]).find(row => row.id === article.id);
      expect(visible).toMatchObject({ categorieIds: [section.id], publishedAt: '2024-01-15T00:00:00.000Z' });
      const after = await snapshot();
      expect(after.INDEPENDENT).toEqual(reordered.INDEPENDENT);
      await as(api().patch(`${url}/categories/${archive.id}`), adminA).send({
        nom: archive.nom, navigationGroup: 'SECTIONS', expectedNavigationRevision: after.expectedRevision,
      }).expect(200);
      expect((await snapshot()).SECTIONS.at(-1)).toBe(archive.id);
      await as(api().delete(`${url}/categories/${section.id}`), adminA).send({ confirmed: false }).expect(400);
      await as(api().delete(`${url}/categories/${section.id}`), adminA).send({ confirmed: true }).expect(204);
      expect(await prisma.article.findUnique({ where: { id: article.id } })).toMatchObject({ status: 'PUBLISHED' });
      expect(await prisma.articleCategory.count({ where: { categoryId: section.id } })).toBe(0);
    });

    it('rejette les organisations invalides, périmées et non administratives', async () => {
      const current = await snapshot();
      const id = current.SECTIONS[0];
      await api().patch(`${url}/category-organization`).send(current).expect(401);
      await organize(current, member).expect(403);
      await organize({ ...current, EXTRA: [] }).expect(400);
      await organize({ ...current, ARCHIVES: null }).expect(400);
      await organize({ ...current, SECTIONS: ['invalide'] }).expect(400);
      await organize({ ...current, SECTIONS: [...current.SECTIONS, id] }).expect(400);
      await organize({ ...current, ARCHIVES: [...current.ARCHIVES, id] }).expect(400);
      await organize({ ...current, SECTIONS: current.SECTIONS.slice(1) }).expect(400);
      await organize({ ...current, SECTIONS: [randomUUID(), ...current.SECTIONS.slice(1)] }).expect(400);
      await as(api().post(`${url}/categories`), adminA).send({ nom: 'Invalide', navigationGroup: 'AUTRE' }).expect(400);
      expect(await snapshot()).toEqual(current);
      await create();
      await organize(current).expect(409);
    });

    it('sérialise deux organisations concurrentes et rejette la seconde révision', async () => {
      const current = await snapshot();
      const lock = await hold(`SELECT pg_advisory_xact_lock(${advisoryLocks.categoryNames})`);
      const first = start(organize(reverse(current, 'SECTIONS')));
      const second = start(organize(reverse(current, 'INDEPENDENT'), adminB));
      try {
        await waiters(2);
      } finally {
        await lock.release();
      }
      expect([(await first).status, (await second).status].sort((a, b) => a - b)).toEqual([204, 409]);
    });

    it.each(['create', 'delete'] as const)('invalide une organisation pendant une %s concurrente', async (operation) => {
      const category = await create();
      const current = await snapshot();
      const lock = await hold(`SELECT pg_advisory_xact_lock(${advisoryLocks.categoryNames})`);
      const write = operation === 'create'
        ? create()
        : start(as(api().delete(`${url}/categories/${category.id}`), adminA).send({ confirmed: true }).expect(204));
      let save: Promise<request.Response> | undefined;
      try {
        await waiters(1);
        save = start(organize(reverse(current, 'SECTIONS'), adminB));
        await waiters(2);
      } finally {
        await lock.release();
      }
      await write;
      expect((await save)?.status).toBe(409);
    });

    it('annule tous les déplacements si une mise à jour intermédiaire échoue', async () => {
      const current = await snapshot();
      const reordered = reverse(current, 'SECTIONS');
      await withFault('acid_category', 'categories', `NEW.id = ${quoted(reordered.SECTIONS.at(-1)!)}`, async () => {
        await organize(reordered).expect(500);
      });
      expect(await snapshot()).toEqual(current);
    });
  });

  describe('Médias et fichiers', () => {
    async function acceptedText() {
      const path = `documents/${randomUUID()}.txt`;
      const data = Buffer.from('Texte privé réservé aux membres.');
      await mkdir('storage/documents', { recursive: true, mode: 0o700 });
      await writeStoredFileDurably(`storage/${path}`, data);
      return prisma.media.create({ data: {
        type: 'DOCUMENT', format: 'DOCUMENT', name: `Fichier de recette ${randomUUID()}`, originalName: 'recette.txt',
        path, sizeBytes: BigInt(data.length),
        document: { create: { previewStatus: 'READY', extension: 'txt', mimeType: 'text/plain' } },
      } });
    }

    it('protège les documents avec leur référence de version et interdit la suppression d’un média référencé', async () => {
      const [media, other] = await Promise.all([acceptedText(), acceptedText()]);
      const articleId = await draftArticle('Dossier documentaire');
      const draft = { titre: 'Dossier documentaire', categorieIds: [], tagIds: [], coverMediaId: null,
        blocks: [{ type: 'document', document: { title: 'Ressources', items: [{ mediaId: media.id }] } }],
      };
      const saved = await as(api().patch(`${admin}/content/articles/${articleId}`), adminA).send(draft).expect(200);
      const blockId = saved.body.blocks[0].id as string;
      const path = (mediaId: string) => `/api/v1/articles/${articleId}/blocks/${blockId}/documents/${mediaId}`;
      await api().get(`${path(media.id)}/file`).expect(401);
      await as(api().get(`${path(media.id)}/text`), member).expect(404);
      await as(api().get(`${admin}/content/documents/${media.id}/file`), member).expect(403);
      const preview = await as(api().get(`${admin}/content/documents/${media.id}/text`), adminA).expect(200);
      expect(preview.body.text).toBe('Texte privé réservé aux membres.');
      await as(api().delete(`${admin}/content/media/${media.id}`), adminB).expect(409);
      await as(api().post(`${admin}/content/articles/${articleId}/actions`), adminA)
        .send({ action: 'schedule', at: new Date(Date.now() + 3_600_000).toISOString() }).expect(200);
      await as(api().get(`${path(media.id)}/file`), member).expect(404);
      await as(api().post(`${admin}/content/articles/${articleId}/actions`), adminA).send({ action: 'publish' }).expect(200);
      const downloaded = await as(api().get(`${path(media.id)}/file`).set('Range', 'bytes=0-9'), member).expect(200);
      expect(downloaded.headers['cache-control']).toBe('private, no-store');
      expect(downloaded.headers['content-disposition']).toMatch(/^attachment;/);
      const { slug } = await prisma.article.findUniqueOrThrow({ where: { id: articleId }, select: { slug: true } });
      const publicContent = await api().get(`/api/v1/content/articles/${slug}`).expect(200);
      const document = publicContent.body.article.blocks[0].document;
      expect(document.items).toMatchObject([{ mediaId: media.id, name: media.name, extension: 'txt' }]);
      expect(JSON.stringify(document)).not.toContain('Texte privé');
      expect(JSON.stringify(document)).not.toContain(media.path);
      await as(api().get(`${path(other.id)}/text`), member).expect(404);
      await prisma.documentMedia.update({ where: { mediaId: media.id }, data: { blockedAt: new Date() } });
      await as(api().get(`${path(media.id)}/file`), member).expect(404);
      await prisma.documentMedia.update({ where: { mediaId: media.id }, data: { blockedAt: null } });
      await as(api().post(`${admin}/content/articles/${articleId}/actions`), adminA).send({ action: 'trash' }).expect(200);
      await as(api().get(`${path(media.id)}/text`), member).expect(404);
      await as(api().delete(`${admin}/content/media/${media.id}`), adminB).expect(409);
    });

    it.each(['enregistrement d’abord', 'suppression d’abord'])('arbitre l’association et la suppression du document (%s)', async order => {
      const media = await acceptedText();
      const articleId = await draftArticle('Référence concurrente');
      const save = () => start(as(api().patch(`${admin}/content/articles/${articleId}`), adminA).send({
        titre: 'Référence concurrente', blocks: [{ type: 'document', document: { items: [{ mediaId: media.id }] } }],
        categorieIds: [], tagIds: [], coverMediaId: null,
      }));
      const remove = () => start(as(api().delete(`${admin}/content/media/${media.id}`), adminB));
      const lock = await hold(`SELECT id FROM media WHERE id = ${quoted(media.id)} FOR UPDATE`);
      const keep = order === 'enregistrement d’abord';
      const operations = keep ? [save, remove] : [remove, save];
      const first = operations[0]();
      await waiters(1);
      const second = operations[1]();
      await waiters(2);
      await lock.release();
      expect([(await first).status, (await second).status]).toEqual(keep ? [200, 409] : [204, 400]);
      expect(await prisma.articleBlockDocument.count({ where: { mediaId: media.id } })).toBe(keep ? 1 : 0);
      expect(await storedFiles('storage/documents')).toEqual(keep
        ? expect.arrayContaining([media.path.split('/')[1]]) : expect.not.arrayContaining([media.path.split('/')[1]]));
    });

    async function uploadGpx() {
      const result = await as(api().post(`${admin}/content/gpx`), adminB).field('nom', `parcours-${randomUUID()}.gpx`).attach('file', gpx, 'parcours.gpx').expect(201);
      return result.body.id as string;
    }
    const trailBlock = (mediaId: string) => ({
      type: 'randonnee', mediaId,
      visibility: { distance: true, duration: true, difficulty: true, description: true,
        departure: true, arrival: true, elevationGain: true, elevationLoss: true, elevationMin: true, elevationMax: true,
        map: true, download: true },
      mapSettings: { slopes: true, profile: true, initialMode: 'classic' },
      trail: { name: 'Boucle', description: '', difficulty: null, distance: null, durationSeconds: null,
        departureAt: null, arrivalAt: null, elevationGain: null, elevationLoss: null, elevationMin: null, elevationMax: null },
    });
    const gpxReferences = (id: string) => prisma.articleBlock.count({ where: { data: { path: ['trail', 'gpxMediaId'], equals: id } } });

    it.each(['enregistrement d’abord', 'suppression d’abord'])('GPX supprimé pendant l’enregistrement d’un article (%s)', async (order) => {
      const gpxId = await uploadGpx();
      const articleId = await draftArticle(`GPX ${order}`);
      const save = () => start(as(api().patch(`${admin}/content/articles/${articleId}`), adminA)
        .send({ titre: 'Avec GPX', blocks: [trailBlock(gpxId)], categorieIds: [], tagIds: [], coverMediaId: null }));
      const remove = () => start(as(api().delete(`${admin}/content/media/${gpxId}`), adminB));
      const lock = await hold(`SELECT id FROM media WHERE id = ${quoted(gpxId)} FOR UPDATE`);
      const [firstCall, secondCall] = order === 'enregistrement d’abord' ? [save, remove] : [remove, save];
      const first = firstCall();
      await waiters(1);
      const second = secondCall();
      await waiters(2);
      await lock.release();
      const [saved, deleted] = order === 'enregistrement d’abord' ? [await first, await second] : [await second, await first];
      const media = await prisma.media.findUnique({ where: { id: gpxId } });
      const files = await storedFiles('storage/trails');
      if (order === 'enregistrement d’abord') {
        expect([saved.status, deleted.status]).toEqual([200, 409]);
        expect(media).not.toBeNull();
        expect(await gpxReferences(gpxId)).toBe(1);
        expect(files).toContain(media!.path.slice('trails/'.length));
      } else {
        expect([saved.status, deleted.status]).toEqual([400, 204]);
        expect(media).toBeNull();
        expect(await gpxReferences(gpxId)).toBe(0);
      }
    });

    it.each(['import d’abord', 'suppression d’abord'])('dossier supprimé pendant un import (%s)', async (order) => {
      const folder = await as(api().post(`${admin}/content/media-folders`), adminA).send({ nom: `Dossier ${order}` }).expect(201);
      const name = `Import ${randomUUID()}`;
      const image = await png();
      const before = await storedFiles('storage/content-images');
      const upload = () => start(as(api().post(`${admin}/content/media`).query({ folderId: folder.body.id }), adminA)
        .attach('image', image, 'photo.png').field('nom', name).field('alt', 'Photo de recette'));
      const remove = () => start(as(api().delete(`${admin}/content/media-folders/${folder.body.id}`), adminB).send({ confirmed: true }));
      const lock = await hold(`SELECT id FROM media_folders WHERE id = ${quoted(folder.body.id)} FOR UPDATE`);
      const [firstCall, secondCall] = order === 'import d’abord' ? [upload, remove] : [remove, upload];
      const first = firstCall();
      await waiters(1);
      const second = secondCall();
      await waiters(2);
      await lock.release();
      const [imported, deleted] = order === 'import d’abord' ? [await first, await second] : [await second, await first];
      const media = await prisma.media.findFirst({ where: { name } });
      const after = await storedFiles('storage/content-images');
      expect(deleted.status).toBe(204);
      expect(await prisma.mediaFolder.findUnique({ where: { id: folder.body.id } })).toBeNull();
      if (order === 'import d’abord') {
        expect(imported.status).toBe(201);
        expect(media).toMatchObject({ folderId: null });
        expect(after).toEqual(expect.arrayContaining([...before, media!.path.slice('content/'.length)]));
        expect(after).toHaveLength(before.length + 1);
      } else {
        expect(imported.status).toBe(404);
        expect(media).toBeNull();
        expect(after.sort()).toEqual(before.sort());
      }
    });

    it('panne SQL après écriture complète du fichier : ni ligne ni fichier restant', async () => {
      const before = await storedFiles('storage/content-images');
      const image = await png();
      await withFault('acid_media', 'media', `NEW.name = 'Panne ACID'`, () =>
        as(api().post(`${admin}/content/media`), adminA).attach('image', image, 'panne.png').field('nom', 'Panne ACID').field('alt', 'Panne').expect(500));
      expect(await prisma.media.count({ where: { name: 'Panne ACID' } })).toBe(0);
      expect((await storedFiles('storage/content-images')).sort()).toEqual(before.sort());
    });

    it('ACID-004 : la concordance du volume de recette ne signale ni orphelin ni référence manquante', async () => {
      // Les médias des exécutions précédentes pointent vers d'autres volumes jetables : seuls ceux de cette exécution comptent.
      const report = await reconcileMedia(
        defaultStorageRoots('storage/avatars'),
        async () => (await prisma.media.findMany({ select: { id: true, path: true } })).filter(row => !preexisting.has(row.id)),
        { minOrphanAgeMs: 0 },
      );
      expect(report.present).toBeGreaterThan(0);
      expect(report.missing).toEqual([]);
      expect(report.orphans).toEqual([]);
      expect(report.ignored).toEqual([]);
    });
  });

  describe('ACID-010 : réinitialisation du mot de passe', () => {
    async function resetToken(userId: string, expiresAt = new Date(Date.now() + 30 * 60_000), createdAt = new Date()) {
      const token = opaqueToken();
      await prisma.accountToken.create({ data: { userId, purpose: 'PASSWORD_RESET', tokenHash: tokenHash(token), createdAt, expiresAt } });
      return token;
    }
    const reset = (token: string, value = 'Nouveau mot de passe 2026') =>
      api().post('/api/v1/auth/password/reset').send({ token, password: value, passwordConfirmation: value });
    const login = (email: string, value: string) => api().post('/api/v1/auth/login').send({ email, password: value });

    it('deux consommations simultanées : une seule réussit, sessions révoquées, nouveau mot de passe actif', async () => {
      const user = await actor('USER', true);
      const { email } = (await prisma.user.findUniqueOrThrow({ where: { id: user.id } }));
      const token = await resetToken(user.id);
      const lock = await hold(`SELECT id FROM users WHERE id = ${quoted(user.id)} FOR UPDATE`);
      const first = start(reset(token));
      const second = start(reset(token, 'Autre mot de passe 2026'));
      await waiters(2);
      await lock.release();
      const statuses = [(await first).status, (await second).status].sort((a, b) => a - b);
      expect(statuses).toEqual([204, 400]);
      expect(await prisma.session.count({ where: { userId: user.id, revokedAt: null } })).toBe(0);
      expect(await prisma.accountToken.count({ where: { tokenHash: tokenHash(token), consumedAt: { not: null } } })).toBe(1);
      const accepted = (await login(email, 'Nouveau mot de passe 2026')).status === 200 ? 'Nouveau mot de passe 2026' : 'Autre mot de passe 2026';
      await login(email, accepted).expect(200);
      await login(email, password).expect(401);
      await reset(token).expect(400);
    });

    it('jeton expiré refusé ; transaction échouée sans consommation, puis réussite', async () => {
      const expired = await actor('USER', true);
      await reset(await resetToken(expired.id, new Date(Date.now() - 1_000), new Date(Date.now() - 60_000))).expect(400);
      const user = await actor('USER', true);
      const token = await resetToken(user.id);
      const before = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      await withFault('acid_user', 'users', `NEW.id = ${quoted(user.id)} AND NEW.password_hash IS DISTINCT FROM OLD.password_hash`,
        () => reset(token).expect(500));
      expect(await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({ passwordHash: before.passwordHash });
      expect(await prisma.accountToken.findUniqueOrThrow({ where: { tokenHash: tokenHash(token) } })).toMatchObject({ consumedAt: null });
      expect(await prisma.session.count({ where: { userId: user.id, revokedAt: null } })).toBe(1);
      await reset(token).expect(204);
    });
  });
  describe('Suppressions groupées du journal', () => {
    it('sans trace écrite, aucune entrée n’est supprimée ; la reprise supprime le nombre exact', async () => {
      const tag = randomUUID();
      for (let index = 0; index < 3; index += 1) {
        await prisma.activityLog.create({ data: { userId: adminA.id, action: 'UPDATE', target: 'COMMENT', description: `Panne ${tag}` } });
      }
      const total = await prisma.activityLog.count();
      // La trace d'une suppression groupée échoue : la suppression déjà exécutée doit être annulée avec elle.
      await withFault('acid_journal', 'activity_logs', `NEW.target = 'ACTIVITY_LOG' AND NEW.action = 'DELETE'`, async () => {
        await as(api().delete(`${admin}/journal?element=${tag}`), adminA).send({ confirmation: 'SUPPRIMER' }).expect(500);
        await as(api().delete(`${admin}/journal/all`), adminA).send({ confirmation: 'VIDER' }).expect(500);
      });
      expect(await prisma.activityLog.count()).toBe(total);
      expect(await prisma.activityLog.count({ where: { description: `Panne ${tag}` } })).toBe(3);

      expect((await as(api().delete(`${admin}/journal?element=${tag}`), adminA).send({ confirmation: 'SUPPRIMER' }).expect(200)).body)
        .toEqual({ deleted: 3 });
      expect(await prisma.activityLog.count()).toBe(total - 3 + 1);
    });
  });
});
