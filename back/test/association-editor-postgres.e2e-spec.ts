import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { RuntimeConfig } from '../src/config/runtime.module.js';
import { ArticlesService } from '../src/content/articles.service.js';
import { configureHttp } from '../src/http.js';
import { PrismaService } from '../src/prisma/prisma.module.js';
import { storedFilePath } from '../src/storage-paths.js';
import { writeStoredFileDurably } from '../src/stored-file.js';
import { createTestSession } from './support/sessions.js';
import { testRuntimeConfig } from './support/runtime-config.js';

// Page Association éditée avec les blocs des articles, et signature institutionnelle des articles.
// Base PostgreSQL locale et jetable ; les fichiers sont écrits dans un répertoire temporaire.
const isolatedUrl = process.env.PROJETASSOS_ASSOCIATION_TEST_DATABASE_URL;
const prefix = '/api/v1';
const admin = `${prefix}/admin`;
type Actor = { id: string; token: string };

const coordonnees = {
  adresse: '1 rue de la Mairie', codePostal: '88380', ville: 'Arches', telephone: '', email: 'contact@example.test',
  latitude: '48.12', longitude: '6.53', horaires: '', facebook: 'https://www.facebook.com/capsc', instagram: '', youtube: '',
};

describe.skipIf(!isolatedUrl)('Page Association et signature institutionnelle sur PostgreSQL isolé', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let workdir: string;
  let previousCwd: string;
  let adminA: Actor;
  let adminB: Actor;
  let member: Actor;
  const api = () => request(app.getHttpServer());
  const as = <T extends request.Test>(call: T, actor: Actor) => call.auth(actor.token, { type: 'bearer' });
  const saveAssociation = (blocks: unknown[], actor = adminA) =>
    as(api().patch(`${admin}/association`), actor).send({ blocks, coordonnees });

  async function actor(role: 'ADMIN' | 'USER'): Promise<Actor> {
    const user = await prisma.user.create({ data: {
      role, email: `${randomUUID()}@example.test`, googleId: randomUUID(),
      profile: { create: { firstName: 'Camille', lastName: 'Recette' } },
    } });
    return { id: user.id, token: (await createTestSession(app, user.id)).accessToken };
  }

  async function uploadImage() {
    const image = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#2d6a4f' } }).png().toBuffer();
    const result = await as(api().post(`${admin}/content/media`), adminA)
      .attach('image', image, 'photo.png').field('nom', `Photo ${randomUUID()}`).field('alt', 'Photo de recette').expect(201);
    return result.body.id as string;
  }

  async function uploadGpx() {
    const gpx = Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Recette" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>
      <trkpt lat="48.10" lon="7.10"><ele>400</ele></trkpt><trkpt lat="48.11" lon="7.12"><ele>450</ele></trkpt></trkseg></trk></gpx>`);
    const result = await as(api().post(`${admin}/content/gpx`), adminA)
      .field('nom', `parcours-${randomUUID()}.gpx`).attach('file', gpx, 'parcours.gpx').expect(201);
    return result.body.id as string;
  }

  /** PDF de la médiathèque, créé directement : seul le contrôle d'accès est vérifié, pas le format. */
  async function storedPdf() {
    const path = `content/${randomUUID()}.pdf`;
    const file = storedFilePath('content', path)!;
    await mkdir(dirname(file), { recursive: true });
    await writeStoredFileDurably(file, Buffer.from('%PDF-1.4\n%%EOF\n'));
    return prisma.media.create({ data: { type: 'PDF', format: 'PDF', name: `PDF ${randomUUID()}`, path, sizeBytes: 15n } });
  }

  /** Document accepté, sans fichier : le mode « status » ne lit pas le fichier. */
  const acceptedDocument = () => prisma.media.create({ data: {
    type: 'DOCUMENT', format: 'DOCUMENT', name: `Document ${randomUUID()}`, originalName: 'statuts.txt',
    path: `documents/${randomUUID()}.txt`, sizeBytes: 12n,
    document: { create: { previewStatus: 'READY', extension: 'txt', mimeType: 'text/plain' } },
  } });

  const trailBlock = (mediaId: string) => ({
    type: 'randonnee', mediaId,
    visibility: { distance: true, duration: true, difficulty: true, description: true,
      departure: true, arrival: true, elevationGain: true, elevationLoss: true, elevationMin: true, elevationMax: true,
      map: true, download: true },
    mapSettings: { slopes: true, profile: true, initialMode: 'classic' },
    trail: { name: 'Boucle des Arches', description: '', difficulty: null, distance: null, durationSeconds: null,
      departureAt: null, arrivalAt: null, elevationGain: null, elevationLoss: null, elevationMin: null, elevationMax: null },
  });

  beforeAll(async () => {
    const databaseUrl = new URL(isolatedUrl!);
    if (databaseUrl.hostname !== '127.0.0.1' || databaseUrl.pathname !== '/projetassos_association_test')
      throw new Error('Cette suite exige une base PostgreSQL locale et jetable projetassos_association_test.');
    previousCwd = process.cwd();
    workdir = await mkdtemp(join(tmpdir(), 'projetassos-association-'));
    process.chdir(workdir);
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
    if (previousCwd) process.chdir(previousCwd);
    if (workdir) await rm(workdir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await prisma.association.deleteMany();
  });

  describe('Page Association', () => {
    it('enregistre tous les types de blocs des articles et protège leurs médias', async () => {
      const [first, second, gpx, pdf, document] = [await uploadImage(), await uploadImage(), await uploadGpx(), await storedPdf(), await acceptedDocument()];
      const saved = await saveAssociation([
        { type: 'titre', text: 'Notre histoire', format: { richText: [{ text: 'Notre histoire', marks: ['bold'] }] } },
        { type: 'carrousel', slides: [{ mediaId: first, alt: 'Fête du village' }, { mediaId: second, alt: '', decorative: true }] },
        { type: 'pdf', mediaId: pdf.id, text: 'Statuts', pdf: { display: true, download: false } },
        { type: 'document', document: { title: 'Documents', items: [{ mediaId: document.id, title: 'Règlement' }] } },
        trailBlock(gpx),
        { type: 'localisation', location: { title: 'Local', address: 'Arches', description: '', latitude: 48.12, longitude: 6.53 } },
      ]).expect(200);
      const blocks = saved.body.blocks as { id: string; type: string; mediaId?: string }[];
      expect(blocks.map(block => block.type)).toEqual(['titre', 'carrousel', 'pdf', 'document', 'randonnee', 'localisation']);
      // Réponse d'administration : références internes comprises.
      expect(blocks[2].mediaId).toBe(pdf.id);
      expect(blocks[4].mediaId).toBe(gpx);
      expect(await prisma.associationBlockImage.count()).toBe(2);
      expect(await prisma.associationBlockDocument.count()).toBe(1);

      // Lecture publique : texte enrichi, images du carrousel, aucune référence interne de PDF ni de GPX.
      const publicPage = (await api().get(`${prefix}/association`).expect(200)).body;
      expect(publicPage.blocks[0]).toMatchObject({ type: 'titre', format: { richText: [{ text: 'Notre histoire', marks: ['bold'] }] } });
      expect(publicPage.blocks[1].slides).toEqual([{ mediaId: first, alt: 'Fête du village' }, { mediaId: second, alt: '', decorative: true }]);
      expect(publicPage.blocks[2].mediaId).toBeUndefined();
      expect(publicPage.blocks[4].mediaId).toBeUndefined();
      expect(publicPage.medias.map((media: { id: string }) => media.id).sort()).toEqual([first, second].sort());
      // La lecture d'administration est réservée aux administrateurs.
      await api().get(`${admin}/association`).expect(401);
      await as(api().get(`${admin}/association`), member).expect(403);
      expect((await as(api().get(`${admin}/association`), adminB).expect(200)).body.blocks[2].mediaId).toBe(pdf.id);

      // Images du carrousel : publiques, et non supprimables tant qu'elles sont utilisées.
      await api().get(`${prefix}/media/${second}`).expect(200);
      for (const id of [first, gpx, pdf.id, document.id])
        await as(api().delete(`${admin}/content/media/${id}`), adminB).expect(409);
      const details = (await as(api().get(`${admin}/content/media/${document.id}`), adminA).expect(200)).body;
      expect(details.usage.association).toBe(true);

      // PDF : seuls les accès autorisés par le bloc sont servis.
      const pdfPath = `${prefix}/association/blocks/${blocks[2].id}/pdf`;
      await api().get(`${pdfPath}/view`).expect(200);
      await api().get(`${pdfPath}/download`).expect(404);
      await api().get(`${prefix}/association/blocks/${blocks[1].id}/pdf/view`).expect(404);

      // Documents : comptes actifs seulement, et uniquement le document de ce bloc.
      const documentPath = `${prefix}/association/blocks/${blocks[3].id}/documents/${document.id}/status`;
      await api().get(documentPath).expect(401);
      await as(api().get(documentPath), member).expect(200);
      const other = await acceptedDocument();
      await as(api().get(`${prefix}/association/blocks/${blocks[3].id}/documents/${other.id}/status`), member).expect(404);
      await as(api().get(`${prefix}/articles/${randomUUID()}/blocks/${blocks[3].id}/documents/${document.id}/status`), member).expect(404);

      // GPX : carte publique, téléchargement réservé aux comptes connectés.
      const gpxPath = `${prefix}/association/blocks/${blocks[4].id}/gpx`;
      expect((await api().get(`${gpxPath}/map`).expect(200)).body.samples.length).toBe(1);
      await api().get(gpxPath).expect(401);
      await as(api().get(gpxPath), member).expect(200);

      // Une fois les blocs retirés, les médias redeviennent supprimables.
      await saveAssociation([]).expect(200);
      await api().get(`${prefix}/media/${second}`).expect(404);
      await as(api().delete(`${admin}/content/media/${first}`), adminB).expect(204);
      await as(api().delete(`${admin}/content/media/${gpx}`), adminB).expect(204);
    });

    it('refuse une page incomplète sans rien modifier, et réserve l’écriture aux administrateurs', async () => {
      const image = await uploadImage();
      await saveAssociation([{ type: 'paragraphe', text: 'Bienvenue au CAPSC.' }]).expect(200);
      const before = (await api().get(`${prefix}/association`).expect(200)).body;
      // La page est publiée dès l'enregistrement : un carrousel d'une seule image est refusé, comme à la publication d'un article.
      const refused = await saveAssociation([{ type: 'carrousel', slides: [{ mediaId: image, alt: 'Seule' }] }]).expect(400);
      expect(refused.body.message).toContain('au moins deux images');
      await saveAssociation([{ type: 'document', document: { items: [] } }]).expect(400);
      await saveAssociation([{ type: 'image', mediaId: randomUUID(), alt: 'Absente' }]).expect(400);
      await saveAssociation([{ type: 'paragraphe', text: 'Modification' }], member).expect(403);
      expect((await api().get(`${prefix}/association`).expect(200)).body).toEqual(before);
      expect(await prisma.associationBlockImage.count()).toBe(0);
      expect(await prisma.activityLog.count({ where: { target: 'ASSOCIATION', userId: member.id } })).toBe(0);
    });

    it('conserve les coordonnées et réseaux sociaux enregistrés avec les blocs', async () => {
      await saveAssociation([{ type: 'citation', text: 'Ensemble' }]).expect(200);
      const page = (await api().get(`${prefix}/association`).expect(200)).body;
      expect(page.coordonnees).toEqual(coordonnees);
    });
  });

  describe('Signature institutionnelle', () => {
    async function publishedArticle(title: string, signature: string, author = adminA) {
      const created = await as(api().post(`${admin}/content/articles`), author).send({
        titre: title, authorNameFormat: signature, blocks: [{ type: 'paragraphe', text: 'Compte rendu.' }],
        categorieIds: [], tagIds: [], coverMediaId: null,
      }).expect(201);
      await as(api().post(`${admin}/content/articles/${created.body.id}/actions`), author).send({ action: 'publish' }).expect(200);
      return prisma.article.findUniqueOrThrow({ where: { id: created.body.id }, select: { id: true, slug: true } });
    }
    const publicArticle = async (slug: string) => (await api().get(`${prefix}/content/articles/${slug}`).expect(200)).body.article;

    it('signe au nom de l’association, sans lien de profil, en gardant l’auteur technique', async () => {
      const article = await publishedArticle(`Assemblée générale ${randomUUID()}`, 'ASSOCIATION');
      expect(await publicArticle(article.slug)).toMatchObject({ auteurLabel: "CAPSC d'Arches", auteurId: '' });
      const detail = (await as(api().get(`${admin}/content/articles/${article.id}`), adminB).expect(200)).body;
      expect(detail).toMatchObject({ auteurId: adminA.id, authorNameFormat: 'ASSOCIATION', auteurLabel: "CAPSC d'Arches" });
      expect(detail.authorNameOptions.ASSOCIATION).toBe("CAPSC d'Arches");
      expect(await prisma.activityLog.count({ where: { targetId: article.id, userId: adminA.id, action: 'PUBLISH' } })).toBe(1);
      // Recherche publique et liste d'administration retrouvent l'article par sa signature.
      const list = (await api().get(`${prefix}/content/articles`).query({ q: "CAPSC d'Arches" }).expect(200)).body;
      expect(list.articles.map((item: { id: string }) => item.id)).toContain(article.id);
      expect(list.articles.find((item: { id: string }) => item.id === article.id)).toMatchObject({ auteurId: '', auteurLabel: "CAPSC d'Arches" });
      const adminList = (await as(api().get(`${admin}/content/articles`).query({ q: 'capsc d', status: 'PUBLISHED' }), adminA).expect(200)).body;
      expect(adminList.articles.map((item: { id: string }) => item.id)).toContain(article.id);
    });

    it('versionne la signature : la version de travail ne change pas la version publique', async () => {
      const article = await publishedArticle(`Sortie ${randomUUID()}`, 'FULL');
      expect((await publicArticle(article.slug)).auteurLabel).toBe('Camille Recette');
      await as(api().patch(`${admin}/content/articles/${article.id}`), adminA).send({
        titre: 'Sortie', authorNameFormat: 'ASSOCIATION', blocks: [{ type: 'paragraphe', text: 'Compte rendu.' }],
        categorieIds: [], tagIds: [], coverMediaId: null,
      }).expect(200);
      expect((await publicArticle(article.slug)).auteurLabel).toBe('Camille Recette');
      await as(api().post(`${admin}/content/articles/${article.id}/actions`), adminA).send({ action: 'publish' }).expect(200);
      expect(await publicArticle(article.slug)).toMatchObject({ auteurLabel: "CAPSC d'Arches", auteurId: '' });
    });

    it('reste « CAPSC d’Arches » après la suppression du compte du rédacteur', async () => {
      const writer = await actor('ADMIN');
      const signed = await publishedArticle(`Bilan ${randomUUID()}`, 'ASSOCIATION', writer);
      const personal = await publishedArticle(`Récit ${randomUUID()}`, 'FULL', writer);
      await prisma.user.delete({ where: { id: writer.id } });
      expect(await publicArticle(signed.slug)).toMatchObject({ auteurLabel: "CAPSC d'Arches", auteurId: '' });
      expect((await publicArticle(personal.slug)).auteurLabel).toBe('Utilisateur supprimé');
    });

    it('n’est disponible ni pour un profil ni pour un utilisateur non administrateur', async () => {
      await as(api().patch(`${prefix}/profiles/me/public-name`), member).send({ publicNameFormat: 'ASSOCIATION' }).expect(400);
      await as(api().post(`${admin}/content/articles`), member).send({
        titre: 'Usurpation', authorNameFormat: 'ASSOCIATION', blocks: [], categorieIds: [], tagIds: [], coverMediaId: null,
      }).expect(403);
      await as(api().post(`${admin}/content/articles`), adminA).send({
        titre: 'Signature inconnue', authorNameFormat: 'CAPSC', blocks: [], categorieIds: [], tagIds: [], coverMediaId: null,
      }).expect(400);
    });
  });
});
