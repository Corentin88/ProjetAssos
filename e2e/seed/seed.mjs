// Seed E2E, exécuté dans l'image du backend de production (service Compose « seed », profil e2e-tools).
//   prepare : garde-fous, remise à zéro complète (base, stockage, Mailpit), comptes et statistiques ;
//   content : contenus créés par la véritable API d'administration et par les membres (médias, GPX,
//             document converti par les workers, articles, commentaires, notifications, contact, journal).
// Le code applicatif compilé (hachage des mots de passe, client Prisma) est réutilisé tel quel.
import { readdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import * as dataset from './dataset.mjs';

const requireFromApp = createRequire('/app/package.json');
const { Client } = requireFromApp('pg');
const sharp = requireFromApp('sharp');
const { hashPassword } = await import('/app/dist/src/auth/auth.service.js');
const { RuntimeConfig } = await import('/app/dist/src/config/runtime.module.js');
const { PrismaService } = await import('/app/dist/src/prisma/prisma.module.js');

const expectedMarker = `projetassos-e2e:${process.env.E2E_ENV_ID}`;
const storage = '/app/storage';
const mailpit = 'http://mailpit:8025/api/v1';

function refuse(reason) {
  throw new Error(`Seed E2E refusé : ${reason}`);
}

/**
 * Garde-fous indépendants du seul nom de base : marqueur d'environnement, hôtes Compose internes,
 * comptes attendus, origine publique sur la boucle locale, puis vérification côté serveur PostgreSQL.
 */
function assertConfiguration() {
  if (process.env.E2E_ENVIRONMENT !== 'projetassos-e2e') refuse('E2E_ENVIRONMENT absent.');
  if (!/^[0-9a-f-]{36}$/.test(process.env.E2E_ENV_ID ?? '')) refuse('E2E_ENV_ID invalide.');
  const urls = { DATABASE_URL: 'projetassos_app', MIGRATOR_DATABASE_URL: 'projetassos_migrator' };
  for (const [name, user] of Object.entries(urls)) {
    const url = URL.parse(process.env[name] ?? '');
    if (!url || url.hostname !== 'db' || url.port !== '5432' || url.pathname !== '/projetassos_e2e' || url.username !== user)
      refuse(`${name} ne désigne pas la base E2E interne.`);
  }
  const api = URL.parse(process.env.E2E_API_URL ?? '');
  if (!api || api.hostname !== 'back') refuse('E2E_API_URL ne désigne pas le backend E2E.');
  if (!/^https:\/\/localhost:\d+$/.test(process.env.FRONT_ORIGIN ?? '')) refuse('FRONT_ORIGIN hors boucle locale.');
}

async function connect(variable, expectedUser) {
  const client = new Client({ connectionString: process.env[variable], connectionTimeoutMillis: 5000 });
  await client.connect();
  const { rows: [server] } = await client.query(`SELECT current_database() AS database, current_user AS "user",
    shobj_description(oid, 'pg_database') AS marker FROM pg_database WHERE datname = current_database()`);
  if (server.database !== 'projetassos_e2e' || server.user !== expectedUser || server.marker !== expectedMarker) {
    await client.end();
    refuse('la base connectée ne porte pas le marqueur de cet environnement E2E.');
  }
  return client;
}

/** Vide toutes les tables métier (migrations conservées) avec le compte propriétaire, en une transaction. */
async function wipeDatabase() {
  const client = await connect('MIGRATOR_DATABASE_URL', 'projetassos_migrator');
  try {
    const { rows } = await client.query(`SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY tablename`);
    await client.query('BEGIN');
    await client.query(`TRUNCATE ${rows.map(row => row.name).join(', ')} RESTART IDENTITY CASCADE`);
    await client.query('COMMIT');
    return rows.length;
  } finally {
    await client.end();
  }
}

/** Vide le volume de stockage E2E (seul volume monté sur /app/storage dans ce conteneur). */
async function wipeStorage() {
  let removed = 0;
  for (const entry of await readdir(storage)) {
    await rm(join(storage, entry), { recursive: true, force: true });
    removed++;
  }
  return removed;
}

async function wipeMailpit() {
  const response = await fetch(`${mailpit}/messages`, { method: 'DELETE' });
  if (!response.ok) throw new Error(`Mailpit : ${response.status}`);
}

function prismaClient() {
  return new PrismaService(new RuntimeConfig());
}

function parisDay(offset) {
  const day = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date()));
  day.setUTCDate(day.getUTCDate() - offset);
  return day;
}

async function prepare() {
  const tables = await wipeDatabase();
  const entries = await wipeStorage();
  await wipeMailpit();
  console.log(`Remise à zéro : ${tables} tables vidées, ${entries} entrée(s) de stockage supprimée(s), Mailpit vidé.`);

  const prisma = prismaClient();
  try {
    const passwordHash = await hashPassword(process.env.E2E_ACCOUNT_PASSWORD);
    for (const account of [...Object.values(dataset.accounts), ...dataset.paginationAccounts]) {
      await prisma.user.create({ data: {
        email: account.email, passwordHash, role: account.role,
        profile: { create: { firstName: account.firstName, lastName: account.lastName } },
      } });
    }
    // Entrées de journal datées et identifiables : pagination et suppression filtrée sans toucher aux autres.
    const { id: adminId } = await prisma.user.findUniqueOrThrow({ where: { email: dataset.accounts.admin.email } });
    const { count, marker, month } = dataset.journalFixtures;
    await prisma.activityLog.createMany({ data: Array.from({ length: count }, (_, index) => ({
      userId: adminId, action: 'UPDATE', target: 'DECORATION',
      description: `${marker} n° ${String(index + 1).padStart(2, '0')}.`,
      createdAt: new Date(`${month}-${String(index + 1).padStart(2, '0')}T09:00:00Z`),
    })) });
    const rows = dataset.traffic.flatMap(({ page, pageViews, visits }) =>
      pageViews.map((views, index) => ({ day: parisDay(index + 1), page, articleKey: '', pageViews: views, visits: visits[index] })));
    await prisma.trafficDaily.createMany({ data: rows });
    console.log(`Comptes fictifs : ${Object.keys(dataset.accounts).length} + ${dataset.paginationAccounts.length} de pagination ;`
      + ` journal : ${count} entrées datées ; fréquentation : ${rows.length} lignes.`);
  } finally {
    await prisma.$disconnect();
  }
}

// --- Phase API -------------------------------------------------------------------------------------------

const apiUrl = process.env.E2E_API_URL;
const origin = process.env.FRONT_ORIGIN;

/** Requête vers le vrai backend, avec l'origine publique attendue par BrowserOriginGuard (comme le navigateur). */
async function api(method, path, { token, json, form, expect = [200, 201, 204] } = {}) {
  const headers = { Origin: origin, Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  let body;
  if (json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(json);
  } else if (form) {
    body = new FormData();
    for (const [key, value] of Object.entries(form)) {
      if (value?.data) body.append(key, new Blob([value.data], { type: value.type }), value.filename);
      else body.append(key, value);
    }
  }
  const response = await fetch(`${apiUrl}${path}`, { method, headers, body });
  const text = await response.text();
  if (!expect.includes(response.status)) throw new Error(`${method} ${path} : HTTP ${response.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : undefined;
}

async function login(account) {
  const session = await api('POST', '/auth/login', { json: { email: account.email, password: process.env.E2E_ACCOUNT_PASSWORD } });
  if (!session?.accessToken) throw new Error(`Connexion de ${account.email} sans jeton d'accès.`);
  return session.accessToken;
}

async function image(color) {
  // Dégradé généré : une vraie image JPEG, décodable, sans lien avec les photos de l'association.
  const { width, height } = { width: 1200, height: 800 };
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const offset = (y * width + x) * 3;
    pixels[offset] = (color[0] + x / 8) & 0xff;
    pixels[offset + 1] = (color[1] + y / 6) & 0xff;
    pixels[offset + 2] = color[2];
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } }).jpeg({ quality: 80 }).toBuffer();
}

/** Boucle fictive de 40 points avec altitudes : aucune requête IGN n'est nécessaire. */
function gpx() {
  const points = Array.from({ length: 40 }, (_, index) => {
    const angle = (index / 40) * 2 * Math.PI;
    const lat = (45.2 + 0.01 * Math.sin(angle)).toFixed(6);
    const lon = (5.7 + 0.015 * Math.cos(angle)).toFixed(6);
    const ele = (420 + 35 * Math.sin(angle * 2)).toFixed(1);
    const time = new Date(Date.UTC(2026, 4, 9, 8, 0, 0) + index * 90_000).toISOString();
    return `<trkpt lat="${lat}" lon="${lon}"><ele>${ele}</ele><time>${time}</time></trkpt>`;
  });
  return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="ProjetAssos E2E" xmlns="http://www.topografix.com/GPX/1/1">
<trk><name>${dataset.media.gpx.name}</name><trkseg>${points.join('')}</trkseg></trk>
</gpx>
`);
}

const rtf = Buffer.from('{\\rtf1\\ansi\\deff0 {\\fonttbl {\\f0 Arial;}}\\f0\\fs24 Compte rendu fictif de recette.\\par '
  + 'Ce document ne contient aucune donn\\\'e9e r\\\'e9elle.\\par}');

async function waitForPreview(token, mediaId) {
  // Conversion réelle : document-worker (LibreOffice) puis pdf-worker (comptage des pages).
  for (let attempt = 0; attempt < 180; attempt++) {
    const { status } = await api('GET', `/admin/content/documents/${mediaId}/status`, { token });
    if (status === 'READY') return attempt;
    if (status === 'FAILED') throw new Error('Aperçu du document de recette en échec.');
    await delay(500);
  }
  throw new Error('Aperçu du document de recette non produit après 90 s.');
}

async function content() {
  const admin = await login(dataset.accounts.admin);

  await api('PATCH', '/admin/association', { token: admin, json: {
    blocks: [{ type: 'paragraphe', text: dataset.association.description }],
    coordonnees: {
      adresse: '1 place de la Recette', codePostal: '99999', ville: dataset.association.city, telephone: '',
      email: dataset.association.email, latitude: '', longitude: '', horaires: 'Le samedi matin (fictif)',
      facebook: '', instagram: '', youtube: '',
    },
  } });

  const categoryIds = {};
  for (const category of dataset.categories) {
    const saved = await api('POST', '/admin/content/classification/categories', { token: admin,
      json: { nom: category.name, navigationGroup: category.navigationGroup } });
    categoryIds[category.name] = saved.id;
  }
  const tagIds = {};
  for (const tag of dataset.tags) tagIds[tag] = (await api('POST', '/admin/content/classification/tags', { token: admin, json: { nom: tag } })).id;

  const upload = async (meta, color) => (await api('POST', '/admin/content/media', { token: admin, form: {
    nom: meta.name, alt: meta.alt, image: { data: await image(color), type: 'image/jpeg', filename: `${meta.name}.jpg` },
  } })).id;
  const coverId = await upload(dataset.media.cover, [40, 90, 160]);
  const illustrationId = await upload(dataset.media.illustration, [60, 140, 70]);
  const gpxId = (await api('POST', '/admin/content/gpx', { token: admin, form: {
    nom: dataset.media.gpx.name, file: { data: gpx(), type: 'application/gpx+xml', filename: dataset.media.gpx.file },
  } })).id;
  const documentId = (await api('POST', '/admin/content/media/document', { token: admin, form: {
    nom: dataset.media.document.name, file: { data: rtf, type: 'application/rtf', filename: dataset.media.document.file },
  } })).id;

  const visibility = Object.fromEntries(['distance', 'duration', 'difficulty', 'description', 'map', 'download', 'departure',
    'arrival', 'elevationGain', 'elevationLoss', 'elevationMin', 'elevationMax'].map(key => [key, true]));
  const article = (title, blocks, extra = {}) => ({
    titre: title, blocks, categorieIds: [], tagIds: [], coverMediaId: null, editorialDate: '2026-05-09', ...extra,
  });
  const created = {};
  created.trail = await api('POST', '/admin/content/articles', { token: admin, json: article(dataset.articles.trail.title, [
    { type: 'paragraphe', text: dataset.articles.trail.paragraph },
    { type: 'image', mediaId: illustrationId, alt: dataset.media.illustration.alt },
    { type: 'randonnee', mediaId: gpxId, trail: { name: dataset.media.gpx.name, description: 'Boucle fictive de recette.', difficulty: 'EASY' },
      visibility },
  ], { categorieIds: [categoryIds['Randonnées de recette']], tagIds: [tagIds['Nature (recette)']], coverMediaId: coverId }) });
  created.assembly = await api('POST', '/admin/content/articles', { token: admin, json: article(dataset.articles.assembly.title, [
    { type: 'paragraphe', text: dataset.articles.assembly.paragraph },
    { type: 'document', document: { title: dataset.media.document.name, items: [{ mediaId: documentId }] } },
  ], { categorieIds: [categoryIds['Vie associative de recette']], tagIds: [tagIds['Bénévolat (recette)']] }) });
  created.draft = await api('POST', '/admin/content/articles', { token: admin, json: article(dataset.articles.draft.title, [
    { type: 'paragraphe', text: dataset.articles.draft.paragraph },
  ], { categorieIds: [categoryIds['Archives de recette']] }) });
  for (const key of ['trail', 'assembly'])
    await api('POST', `/admin/content/articles/${created[key].id}/actions`, { token: admin, json: { action: 'publish' } });

  const polls = await waitForPreview(admin, documentId);

  const member = await login(dataset.accounts.member);
  const root = await api('POST', `/articles/${created.trail.id}/comments`, { token: member, json: { contenu: dataset.comments.root } });
  await api('POST', `/articles/${created.assembly.id}/comments`, { token: member, json: { contenu: dataset.comments.assembly } });
  await api('POST', `/articles/${created.assembly.id}/comments`, { token: member, json: { contenu: dataset.comments.moderation } });
  const replier = await login(dataset.accounts.replier);
  await api('POST', `/articles/${created.trail.id}/comments`, { token: replier, json: { contenu: dataset.comments.reply, parentId: root.id } });

  // Suspension réelle : journal d'activité et notification de compte produits par le service.
  const prisma = prismaClient();
  try {
    const { id: suspendedId } = await prisma.user.findUniqueOrThrow({ where: { email: dataset.accounts.suspended.email } });
    await api('PATCH', `/users/${suspendedId}/status`, { token: admin, json: { status: 'SUSPENDED' } });

    for (const message of dataset.contactMessages)
      await api('POST', '/contact', { json: { ...message, consentement: true } });

    const counts = {
      comptes: await prisma.user.count(),
      suspendus: await prisma.user.count({ where: { status: 'SUSPENDED' } }),
      articlesPubliés: await prisma.article.count({ where: { status: 'PUBLISHED' } }),
      brouillons: await prisma.article.count({ where: { status: 'DRAFT' } }),
      commentaires: await prisma.comment.count(),
      notifications: await prisma.notification.count(),
      médias: await prisma.media.count(),
      catégories: await prisma.category.count(),
      étiquettes: await prisma.tag.count(),
      contact: await prisma.contactMessage.count(),
      journal: await prisma.activityLog.count(),
      fréquentation: await prisma.trafficDaily.count(),
    };
    console.log(`Contenus créés par l'API (aperçu documentaire prêt après ${polls} vérification(s)) :`);
    console.log(JSON.stringify(counts));
  } finally {
    await prisma.$disconnect();
  }
}

const phases = { prepare, content };
const phase = process.argv[2];
try {
  assertConfiguration();
  if (!phases[phase]) refuse(`phase inconnue « ${phase} » (prepare ou content).`);
  // Vérification serveur avant toute écriture, y compris pour la phase API.
  await (await connect('DATABASE_URL', 'projetassos_app')).end();
  await phases[phase]();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
