import { randomBytes, randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import sharp from 'sharp';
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

// Aucun fichier réel : seules les lignes PostgreSQL sont éprouvées.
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
vi.mock('../src/content/pdf-render.js', () => ({
  pdfPageCount: vi.fn().mockResolvedValue(1),
  renderPdfPage: vi.fn().mockImplementation(() =>
    sharp({ create: { width: 2, height: 2, channels: 3, background: '#fff' } }).png().toBuffer()),
}));

const databaseUrl = process.env.PROJETASSOS_MEDIA_NAMES_TEST_DATABASE_URL;
const admin = '/api/v1/admin/content';
// Suffixe propre à chaque exécution : la suite reste rejouable sur la même base jetable.
const tag = randomUUID().slice(0, 8);
const gpx = Buffer.from('<gpx xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>' +
  '<trkpt lat="48" lon="7"><ele>350</ele></trkpt><trkpt lat="48.01" lon="7.01"><ele>360</ele></trkpt></trkseg></trk></gpx>');
const pdfBody = '%PDF-1.7\n1 0 obj\n<<>>\nendobj\n';
const pdf = Buffer.from(`${pdfBody}xref\n0 1\n0000000000 65535 f \ntrailer\n<<>>\nstartxref\n${pdfBody.length}\n%%EOF\n`);

describe.skipIf(!databaseUrl)('Noms uniques de la médiathèque sur PostgreSQL réel (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let token: string;
  let png: Buffer;
  const fetch = vi.fn();

  const as = (test: request.Test) => test.auth(token, { type: 'bearer' });
  const api = () => request(app.getHttpServer());
  const at = (folderId?: string | null) => (folderId ? `?folderId=${folderId}` : '');
  const uploadGpx = (nom: string, folderId?: string | null) =>
    as(api().post(`${admin}/gpx${at(folderId)}`)).field('nom', nom).attach('file', gpx, 'trace.gpx');
  const uploadImage = (nom: string, folderId?: string | null) =>
    as(api().post(`${admin}/media${at(folderId)}`)).field('nom', nom).field('alt', 'Paysage').attach('image', png, 'photo.png');
  const uploadPdf = (nom: string, folderId?: string | null) =>
    as(api().post(`${admin}/media/pdf${at(folderId)}`)).field('nom', nom)
      .attach('file', pdf, { filename: 'programme.pdf', contentType: 'application/pdf' });
  const uploadDocument = (nom: string, folderId?: string | null) =>
    as(api().post(`${admin}/media/document${at(folderId)}`)).field('nom', nom)
      .attach('file', Buffer.from('Ordre du jour'), { filename: 'notes.txt', contentType: 'text/plain' });
  const rename = (id: string, nom: string) => as(api().patch(`${admin}/media/${id}`)).send({ nom, alt: '' });
  const move = (ids: string[], folderId: string | null) => as(api().patch(`${admin}/media/move`)).send({ ids, folderId });
  const folder = async (nom: string, parentId?: string) =>
    (await as(api().post(`${admin}/media-folders`)).send({ nom, parentId }).expect(201)).body.id as string;
  const row = (name: string, folderId: string | null = null, data: Partial<Prisma.MediaUncheckedCreateInput> = {}) =>
    prisma.media.create({ data: { name, type: 'GPX', format: 'GPX', path: `trails/${randomUUID()}.gpx`, sizeBytes: 1n, folderId, ...data } });
  const names = async (folderId: string | null) =>
    (await prisma.media.findMany({ where: { folderId, name: { contains: tag } }, select: { name: true }, orderBy: { name: 'asc' } }))
      .map(media => media.name);

  /**
   * Transaction concurrente gardée ouverte : son écriture, invisible pour le contrôle préalable de l'API,
   * bloque l'écriture de l'API sur l'index unique jusqu'au commit. La violation provient alors de PostgreSQL.
   */
  async function concurrently(write: (tx: Prisma.TransactionClient) => Promise<unknown>, call: request.Test) {
    let release!: () => void;
    let written!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const ready = new Promise<void>(resolve => { written = resolve; });
    const held = prisma.$transaction(async tx => { await write(tx); written(); await gate; }, { timeout: 30_000 });
    await ready;
    const response = call.then(result => result);
    // Attente de l'API bloquée sur un verrou de PostgreSQL (index unique ou ligne verrouillée).
    for (let attempt = 0; ; attempt++) {
      const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
        SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      if (waiting) break;
      if (attempt > 200) throw new Error('La requête concurrente n’a pas atteint le verrou attendu.');
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    release();
    await held;
    return response;
  }

  beforeAll(async () => {
    const database = new URL(databaseUrl!);
    if (database.pathname !== '/projetassos_media_names_test' || database.hostname !== '127.0.0.1')
      throw new Error('Ce test exige la base PostgreSQL locale et jetable projetassos_media_names_test.');
    // Aucun appel au service altimétrique : les GPX de test contiennent toutes leurs altitudes.
    vi.stubGlobal('fetch', fetch);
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
    const user = await prisma.user.create({
      data: { email: `${randomUUID()}@example.test`, googleId: randomUUID(), role: 'ADMIN',
        profile: { create: { firstName: 'Admin', lastName: 'Médiathèque' } } },
    });
    token = (await createTestSession(app, user.id)).accessToken;
    png = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#3a7' } }).png().toBuffer();
  });

  afterAll(async () => {
    expect(fetch).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    await app?.close();
  });

  it('importe les quatre types sous un nom libre et refuse un nom pris, à la racine comme dans un dossier', async () => {
    const dossier = await folder(`Imports ${tag}`);
    for (const folderId of [null, dossier]) {
      await uploadImage(`image-${tag}.png`, folderId).expect(201);
      await uploadPdf(`programme-${tag}.pdf`, folderId).expect(201);
      await uploadDocument(`notes-${tag}.txt`, folderId).expect(201);
      await uploadGpx(`parcours-${tag}.gpx`, folderId).expect(201);
      // Même nom, casse différente, espaces superflus, autre type : conflit dans le même emplacement.
      const place = folderId ? `dans le dossier « Imports ${tag} »` : 'à la racine de la médiathèque';
      const refused = await uploadGpx(`PARCOURS-${tag}.GPX`, folderId).expect(409);
      expect(refused.body.message).toBe(`Un média nommé « PARCOURS-${tag}.GPX » existe déjà ${place}. Choisissez un autre nom ou utilisez le média existant.`);
      await uploadImage(`  parcours-${tag}.gpx  `, folderId).expect(409);
      await uploadPdf(`Image-${tag}.png`, folderId).expect(409);
      await uploadDocument(`programme-${tag}.PDF`, folderId).expect(409);
      await uploadImage(`notes-${tag}.txt`, folderId).expect(409);
    }
    // Contenu identique sous un autre nom : autorisé (aucune détection par empreinte).
    await uploadGpx(`parcours-${tag}-2.gpx`).expect(201);
    expect(await names(null)).toEqual([`image-${tag}.png`, `notes-${tag}.txt`, `parcours-${tag}-2.gpx`, `parcours-${tag}.gpx`, `programme-${tag}.pdf`]);
    expect(await names(dossier)).toHaveLength(4);
    // Un refus n'écrit aucun fichier sur disque : contrôle préalable avant l'écriture.
    const { writeStoredFileDurably } = await import('../src/stored-file.js');
    expect(vi.mocked(writeStoredFileDurably)).toHaveBeenCalledTimes(9);
  });

  it('accepte un import multiple partiel puis la reprise du seul fichier corrigé', async () => {
    await row(`existant-${tag}.gpx`);
    const statuses = [];
    for (const nom of [`a-${tag}.gpx`, `existant-${tag}.gpx`, `b-${tag}.gpx`]) statuses.push((await uploadGpx(nom)).status);
    expect(statuses).toEqual([201, 409, 201]);
    await uploadGpx(`existant-${tag}-2.gpx`).expect(201);
    expect((await names(null)).filter(name => /^(a|b|existant)-/.test(name)))
      .toEqual([`a-${tag}.gpx`, `b-${tag}.gpx`, `existant-${tag}-2.gpx`, `existant-${tag}.gpx`]);
  });

  it('exclut les aperçus de PDF et les avatars, et conserve le remplacement explicite', async () => {
    const source = (await uploadPdf(`aperçu-${tag}.pdf`).expect(201)).body;
    // L'aperçu généré porte le nom de son PDF dans le même emplacement : il n'est pas un doublon.
    const preview = (await as(api().post(`${admin}/media/${source.id}/pdf-visual`)).expect(201)).body;
    expect(await prisma.media.findUniqueOrThrow({ where: { id: preview.id } })).toMatchObject({ name: `aperçu-${tag}.pdf`, previewOfId: source.id, folderId: null });
    await row(`aperçu-${tag}.pdf`, null, { type: 'IMAGE', format: 'WEBP', path: `avatars/${randomUUID()}.webp` });
    const image = (await uploadImage(`remplacée-${tag}.png`).expect(201)).body;
    await as(api().post(`${admin}/media/${image.id}/replace`)).attach('image', png, 'autre.png').expect(204);
    expect(await prisma.media.findUniqueOrThrow({ where: { id: image.id } })).toMatchObject({ name: `remplacée-${tag}.png` });
  });

  it('renomme sans conflit, autorise un changement de casse et conserve le nom en cas de refus', async () => {
    const first = await row(`un-${tag}.gpx`);
    const second = await row(`deux-${tag}.gpx`);
    const elsewhere = await row(`un-${tag}.gpx`, await folder(`Ailleurs ${tag}`));
    await rename(first.id, `UN-${tag}.gpx`).expect(204);
    await rename(first.id, `trois-${tag}.gpx`).expect(204);
    const refused = await rename(second.id, ` Trois-${tag}.GPX `).expect(409);
    expect(refused.body.message).toContain('à la racine de la médiathèque');
    expect(await prisma.media.findUniqueOrThrow({ where: { id: second.id } })).toMatchObject({ name: `deux-${tag}.gpx`, path: second.path });
    await rename(elsewhere.id, `trois-${tag}.gpx`).expect(204);
  });

  it('déplace sans conflit et refuse en entier un déplacement en conflit, vers un dossier ou la racine', async () => {
    const destination = await folder(`Destination ${tag}`);
    const kept = await row(`occupé-${tag}.gpx`, destination);
    const free = await row(`libre-${tag}.gpx`);
    const blocked = await row(`OCCUPÉ-${tag}.gpx`);
    const twinA = await row(`jumeau-${tag}.gpx`, await folder(`Source A ${tag}`));
    const twinB = await row(`jumeau-${tag}.gpx`, await folder(`Source B ${tag}`));
    // Un média unique et un média en conflit : aucun des deux n'est déplacé.
    const refused = await move([free.id, blocked.id], destination).expect(409);
    expect(refused.body.message).toBe(`Déplacement impossible : un média nommé « OCCUPÉ-${tag}.gpx » existe déjà dans le dossier « Destination ${tag} ». Renommez ce média avant de le déplacer. Aucun média n'a été déplacé.`);
    expect((await prisma.media.findMany({ where: { id: { in: [free.id, blocked.id] } } })).map(media => media.folderId)).toEqual([null, null]);
    // Deux médias homonymes venus de dossiers différents : conflit entre eux.
    await move([twinA.id, twinB.id], destination).expect(409);
    await move([twinA.id, twinB.id], null).expect(409);
    await move([free.id], destination).expect(204);
    // Retour vers la racine en conflit avec « OCCUPÉ », resté à la racine.
    await move([kept.id], null).expect(409);
    expect((await prisma.media.findUniqueOrThrow({ where: { id: kept.id } })).folderId).toBe(destination);
    // Les autres erreurs gardent leur comportement.
    await move([randomUUID()], destination).expect(404);
  });

  it('impose des noms de dossiers uniques par parent, racine comprise', async () => {
    const parent = await folder(`Randonnées ${tag}`);
    const other = await folder(`Photographies ${tag}`);
    const novembre = await folder('Novembre', parent);
    await folder('Décembre', parent);
    await folder('Novembre', other);
    const refused = await as(api().post(`${admin}/media-folders`)).send({ nom: ' novembre ', parentId: parent }).expect(409);
    expect(refused.body.message).toBe(`Un dossier nommé « novembre » existe déjà dans le dossier « Randonnées ${tag} ». Choisissez un autre nom.`);
    await as(api().post(`${admin}/media-folders`)).send({ nom: `RANDONNÉES ${tag}` }).expect(409);
    await as(api().patch(`${admin}/media-folders/${novembre}`)).send({ nom: 'NOVEMBRE' }).expect(204);
    await as(api().patch(`${admin}/media-folders/${novembre}`)).send({ nom: 'décembre' }).expect(409);
    expect(await prisma.mediaFolder.findUniqueOrThrow({ where: { id: novembre } })).toMatchObject({ name: 'NOVEMBRE' });
    // Les noms de dossiers et de médias sont deux espaces distincts.
    await row(`Photographies ${tag}`);
  });

  it('supprime un dossier sans conflit et refuse en entier une suppression qui créerait un doublon à la racine', async () => {
    const free = await folder(`Libre ${tag}`);
    const inside = await row(`contenu-${tag}.gpx`, free);
    await folder(`Sous-dossier ${tag}`, free);
    await as(api().delete(`${admin}/media-folders/${free}`)).send({ confirmed: true }).expect(204);
    expect((await prisma.media.findUniqueOrThrow({ where: { id: inside.id } })).folderId).toBeNull();

    const blockedByMedia = await folder(`Bloqué média ${tag}`);
    const kept = await row(`racine-${tag}.gpx`, blockedByMedia);
    await row(`Racine-${tag}.gpx`);
    const refused = await as(api().delete(`${admin}/media-folders/${blockedByMedia}`)).send({ confirmed: true }).expect(409);
    expect(refused.body.message).toBe(`Impossible de supprimer ce dossier : le média « racine-${tag}.gpx » existe déjà à la racine. Renommez ou déplacez ces éléments avant de réessayer. Le dossier et son contenu sont conservés.`);
    expect((await prisma.media.findUniqueOrThrow({ where: { id: kept.id } })).folderId).toBe(blockedByMedia);

    const blockedByFolder = await folder(`Bloqué dossier ${tag}`);
    const child = await folder(`Archives ${tag}`, blockedByFolder);
    await folder(`archives ${tag}`);
    const sibling = await row(`sans-conflit-${tag}.gpx`, blockedByFolder);
    expect((await as(api().delete(`${admin}/media-folders/${blockedByFolder}`)).send({ confirmed: true }).expect(409)).body.message)
      .toContain(`le dossier « Archives ${tag} » existe déjà à la racine`);
    expect(await prisma.mediaFolder.findUniqueOrThrow({ where: { id: child } })).toMatchObject({ parentId: blockedByFolder });
    expect((await prisma.media.findUniqueOrThrow({ where: { id: sibling.id } })).folderId).toBe(blockedByFolder);
    // Un sous-dossier homonyme du dossier supprimé prend sa place sans conflit.
    const same = await folder(`Homonyme ${tag}`);
    await folder(`Homonyme ${tag}`, same);
    await as(api().delete(`${admin}/media-folders/${same}`)).send({ confirmed: true }).expect(204);
  });

  it('convertit en 409 les violations de PostgreSQL lors d’écritures concurrentes', async () => {
    // Deux créations simultanées du même dossier : une seule réussit.
    const statuses = await Promise.all([1, 2].map(() =>
      as(api().post(`${admin}/media-folders`)).send({ nom: `Simultané ${tag}` }).then(result => result.status)));
    expect(statuses.sort((a, b) => a - b)).toEqual([201, 409]);

    // Import concurrent d'un même nom : ni ligne ni fichier laissés par l'import refusé.
    vi.mocked(unlink).mockClear();
    const imported = await concurrently(tx => tx.media.create({ data: { name: `course-${tag}.gpx`, type: 'GPX', format: 'GPX',
      path: `trails/${randomUUID()}.gpx`, sizeBytes: 1n } }), uploadGpx(`course-${tag}.gpx`));
    expect(imported.status).toBe(409);
    expect(imported.body.message).toContain(`« course-${tag}.gpx » existe déjà à la racine`);
    expect(await prisma.media.count({ where: { name: `course-${tag}.gpx` } })).toBe(1);
    expect(vi.mocked(unlink)).toHaveBeenCalledWith(expect.stringMatching(/trails[\\/][0-9a-f-]{36}\.gpx$/));

    // Import et renommage concurrents.
    const target = await row(`avant-${tag}.gpx`);
    const renamedFirst = await concurrently(tx => tx.media.update({ where: { id: target.id }, data: { name: `après-${tag}.gpx` } }),
      uploadImage(`après-${tag}.gpx`));
    expect(renamedFirst.status).toBe(409);

    // Deux renommages vers le même nom.
    const other = await row(`autre-${tag}.gpx`);
    const renamed = await concurrently(tx => tx.media.update({ where: { id: target.id }, data: { name: `final-${tag}.gpx` } }),
      rename(other.id, `final-${tag}.gpx`));
    expect(renamed.status).toBe(409);
    expect((await prisma.media.findUniqueOrThrow({ where: { id: other.id } })).name).toBe(`autre-${tag}.gpx`);

    // Deux déplacements vers le même dossier : violation remontée par le SQL brut (P2010).
    const destination = await folder(`Concurrence ${tag}`);
    const movedA = await row(`déplacé-${tag}.gpx`, await folder(`Origine A ${tag}`));
    const movedB = await row(`déplacé-${tag}.gpx`, await folder(`Origine B ${tag}`));
    const moved = await concurrently(tx => tx.media.update({ where: { id: movedA.id }, data: { folderId: destination } }),
      move([movedB.id], destination));
    expect(moved.status).toBe(409);
    expect(moved.body.message).toContain(`« déplacé-${tag}.gpx »`);

    // Deux créations de dossier : l'une attend l'autre sur l'index.
    const created = await concurrently(tx => tx.mediaFolder.create({ data: { name: `Course ${tag}` } }),
      as(api().post(`${admin}/media-folders`)).send({ nom: `course ${tag}` }));
    expect(created.status).toBe(409);
  });

  it('protège la suppression d’un dossier contre un import ou un nom concurrent', async () => {
    // Import en cours dans le dossier : la suppression attend son commit, puis voit le conflit.
    const busy = await folder(`Occupé ${tag}`);
    await row(`arrivée-${tag}.gpx`);
    const waited = await concurrently(tx => tx.media.create({ data: { name: `arrivée-${tag}.gpx`, type: 'GPX', format: 'GPX',
      path: `trails/${randomUUID()}.gpx`, sizeBytes: 1n, folderId: busy } }),
    as(api().delete(`${admin}/media-folders/${busy}`)).send({ confirmed: true }));
    expect(waited.status).toBe(409);
    expect(await prisma.mediaFolder.count({ where: { id: busy } })).toBe(1);

    // Nom pris à la racine après le contrôle : l'index annule toute la suppression.
    const late = await folder(`Tardif ${tag}`);
    const content = await row(`tardif-${tag}.gpx`, late);
    const raced = await concurrently(tx => tx.media.create({ data: { name: `tardif-${tag}.gpx`, type: 'GPX', format: 'GPX',
      path: `trails/${randomUUID()}.gpx`, sizeBytes: 1n } }),
    as(api().delete(`${admin}/media-folders/${late}`)).send({ confirmed: true }));
    expect(raced.status).toBe(409);
    expect(raced.body.message).toContain(`le média « tardif-${tag}.gpx » existe déjà à la racine`);
    expect(await prisma.mediaFolder.count({ where: { id: late } })).toBe(1);
    expect((await prisma.media.findUniqueOrThrow({ where: { id: content.id } })).folderId).toBe(late);
  });

  it('garantit l’unicité dans PostgreSQL même hors de l’API', async () => {
    const folderId = (await prisma.mediaFolder.create({ data: { name: `Direct ${tag}` } })).id;
    await row(`direct-${tag}.gpx`);
    await expect(row(` DIRECT-${tag}.gpx `)).rejects.toMatchObject({ code: 'P2002' });
    await row(`direct-${tag}.gpx`, folderId);
    await expect(row(`Direct-${tag}.gpx`, folderId)).rejects.toMatchObject({ code: 'P2002' });
    await expect(prisma.mediaFolder.create({ data: { name: ` direct ${tag}` } })).rejects.toMatchObject({ code: 'P2002' });
    const indexes = await prisma.$queryRaw<{ indexdef: string }[]>`
      SELECT indexdef FROM pg_indexes WHERE indexname IN ('media_location_name_key', 'media_folders_parent_name_key') ORDER BY indexname`;
    expect(indexes.map(index => index.indexdef)).toEqual([
      'CREATE UNIQUE INDEX media_folders_parent_name_key ON public.media_folders USING btree (parent_id, lower(btrim((name)::text))) NULLS NOT DISTINCT',
      'CREATE UNIQUE INDEX media_location_name_key ON public.media USING btree (folder_id, lower(btrim((name)::text))) NULLS NOT DISTINCT WHERE ((preview_of_id IS NULL) AND (path !~~ \'avatars/%\'::text))',
    ]);
  });

  it('supprime une sélection mixte par requêtes successives et conserve le média référencé', async () => {
    // Même enchaînement que « Supprimer la sélection » : l'endpoint individuel, un média après l'autre.
    const image = (await uploadImage(`sélection-${tag}.png`).expect(201)).body;
    const pdfMedia = (await uploadPdf(`sélection-${tag}.pdf`).expect(201)).body;
    const preview = (await as(api().post(`${admin}/media/${pdfMedia.id}/pdf-visual`)).expect(201)).body;
    const document = (await uploadDocument(`sélection-${tag}.txt`).expect(201)).body;
    const trace = (await uploadGpx(`sélection-${tag}.gpx`).expect(201)).body;
    const used = (await uploadImage(`utilisée-${tag}.png`).expect(201)).body;
    await prisma.category.create({
      data: { name: `Catégorie ${tag}`, slug: `categorie-${tag}`, visualMediaId: used.id, displayOrder: 0 },
    });
    const statuses = [];
    for (const id of [image.id, pdfMedia.id, used.id, document.id, trace.id])
      statuses.push((await as(api().delete(`${admin}/media/${id}`))).status);
    expect(statuses).toEqual([204, 204, 409, 204, 204]);
    // L'aperçu du PDF part avec lui ; le média référencé reste intact.
    expect(await prisma.media.count({ where: { id: { in: [image.id, pdfMedia.id, preview.id, document.id, trace.id] } } })).toBe(0);
    expect(await prisma.media.findUnique({ where: { id: used.id } })).toMatchObject({ name: `utilisée-${tag}.png` });
    // Un média déjà supprimé répond 404, motif « il n'existe plus » côté interface.
    await as(api().delete(`${admin}/media/${image.id}`)).expect(404);
  });
  it('cherche littéralement %, _ et la barre oblique inverse dans la médiathèque', async () => {
    const percent = await row(`remise 50% ${tag}.gpx`);
    await row(`remise 500 ${tag}.gpx`);
    const underscore = await row(`trace_a ${tag}.gpx`);
    await row(`traceXa ${tag}.gpx`);
    const backslash = await row(String.raw`dossier\b ${tag}.gpx`);
    await row(`dossierb ${tag}.gpx`);
    const search = async (q: string) => ((await as(api().get(`${admin}/media?q=${encodeURIComponent(q)}`)).expect(200)).body
      .items as { id: string }[]).map(item => item.id);
    expect(await search(`50% ${tag}`)).toEqual([percent.id]);
    expect(await search(`e_a ${tag}`)).toEqual([underscore.id]);
    expect(await search(String.raw`r\b ${tag}`)).toEqual([backslash.id]);
    expect(await search(`%${tag}`)).toEqual([]);
    expect(await search(`_${tag}`)).toEqual([]);
  });
});
