import { randomBytes } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { UnauthorizedException } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import sharp from 'sharp';
import type { Color } from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { SessionService } from '../src/auth/session.service.js';
import { RuntimeConfig } from '../src/config/runtime.module.js';
import { configureHttp } from '../src/http.js';
import { PrismaService } from '../src/prisma/prisma.module.js';
import { readStoredFile, writeStoredFileDurably } from '../src/stored-file.js';
import { testRuntimeConfig } from './support/runtime-config.js';

vi.mock('node:fs/promises', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs/promises')>()),
  mkdir: vi.fn(),
  unlink: vi.fn(),
}));
// Aucune écriture réelle : les octets produits par Sharp sont inspectés depuis le simulacre.
vi.mock('../src/stored-file.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/stored-file.js')>()),
  readStoredFile: vi.fn(),
  writeStoredFileDurably: vi.fn(),
}));

const uuid = (value: number) => `00000000-0000-4000-a000-${String(value).padStart(12, '0')}`;
const adminUrl = '/api/v1/admin/content';
const mediaId = uuid(1);
const admin = { userId: uuid(6), sessionId: uuid(7), role: 'ADMIN' };
const member = { userId: uuid(8), sessionId: uuid(9), role: 'USER' };
const adminToken = 'Bearer admin';
const memberToken = 'Bearer membre';
const mebibyte = 1024 * 1024;

const transparent = { r: 30, g: 90, b: 60, alpha: 0.5 };
const still = (width = 64, height = 48, background: Color = transparent) =>
  sharp({ create: { width, height, channels: 4, background } });

/**
 * Image opaque dont la moitié droite est entièrement transparente : le GIF ne connaît qu'une
 * transparence binaire, une opacité partielle y deviendrait opaque.
 */
async function holed(width: number, height: number, color: { r: number; g: number; b: number }) {
  const pixels = await still(width, height, { ...color, alpha: 1 }).raw().toBuffer();
  for (let y = 0; y < height; y++)
    for (let x = width / 2; x < width; x++) pixels[(y * width + x) * 4 + 3] = 0;
  return pixels;
}
const holedImage = async (width = 64, height = 48) =>
  sharp(await holed(width, height, { r: 30, g: 90, b: 60 }), { raw: { width, height, channels: 4 } });

/** Animation réelle : images de couleurs distinctes, chacune à moitié transparente. */
async function animation(format: 'gif' | 'webp', frames = 3, delay = 120) {
  const pages = await Promise.all(Array.from({ length: frames }, (_, index) =>
    holed(20, 10, { r: index * 80, g: 40, b: 200 - index * 60 })));
  const image = sharp(Buffer.concat(pages), { raw: { width: 20, height: 10 * frames, channels: 4, pageHeight: 10 } });
  const options = { delay: Array(frames).fill(delay), loop: 0 };
  return format === 'gif' ? image.gif(options).toBuffer() : image.webp(options).toBuffer();
}

/** Dernier fichier « écrit » : chemin et contenu réellement produits. */
function written() {
  const [path, data] = vi.mocked(writeStoredFileDurably).mock.calls.at(-1) as [string, Buffer];
  return { path, data };
}

function fixtures() {
  const media = {
    id: mediaId, name: 'Image', altText: 'Texte', path: `content/${mediaId}.png`, type: 'IMAGE', format: 'PNG',
    sizeBytes: 10n, createdAt: new Date(), updatedAt: new Date(), folderId: null, previewOfId: null, originalName: null,
  };
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    media: {
      create: vi.fn(({ data }) => ({ ...media, ...data })),
      update: vi.fn(),
      findFirst: vi.fn(({ where }) => (where.id === mediaId ? media : null)),
      findUnique: vi.fn().mockResolvedValue(null),
    },
    profile: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({ avatarMediaId: uuid(20) }),
      update: vi.fn(),
    },
    user: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        id: member.userId, email: 'membre@example.org', role: 'USER', status: 'ACTIVE', createdAt: new Date(),
        lastActiveAt: null, passwordHash: 'x', googleId: null, accountTokens: [],
        profile: { firstName: 'Camille', lastName: 'Martin', avatarKind: 'PERSONAL', avatarPreset: null, avatarMediaId: uuid(21), googleAvatar: null, publicNameFormat: 'INITIAL' },
      }),
    },
    activityLog: { create: vi.fn() },
  };
  // Suppression de l'ancien avatar : la ligne est retirée dans la transaction.
  Object.assign(tx.media, { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) });
  return { tx, media, prisma: { ...tx, $transaction: (run: (db: typeof tx) => unknown) => run(tx) } };
}

describe('Formats et conversions des images (IMG-01 à IMG-10, e2e)', () => {
  let app: INestApplication<App>;
  let db: ReturnType<typeof fixtures>;
  const api = () => request(app.getHttpServer());
  const upload = (buffer: Buffer, filename = 'image.bin', contentType = 'application/octet-stream') =>
    api().post(`${adminUrl}/media`).set('Authorization', adminToken)
      .field('nom', 'Image').field('alt', 'Texte').attach('image', buffer, { filename, contentType });

  beforeEach(async () => {
    vi.clearAllMocks();
    db = fixtures();
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(RuntimeConfig)
      .useValue(testRuntimeConfig({
        databaseUrl: new URL('postgresql://127.0.0.1/projetassos'),
        jwtSecret: randomBytes(32).toString('base64url'),
        apiOrigin: 'http://localhost:3000',
        frontOrigin: 'http://localhost:5173',
      }))
      .overrideProvider(PrismaService)
      .useValue(db.prisma)
      .overrideProvider(SessionService)
      .useValue({
        authenticate: (header?: string) => {
          if (!header) throw new UnauthorizedException();
          return header === adminToken ? admin : member;
        },
        assertLive: () => admin,
      })
      .compile();
    app = module.createNestApplication();
    configureHttp(app);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('stocke chaque format importé dans le format prévu, avec une extension et un format cohérents', async () => {
    const cases = [
      { input: await still().jpeg().toBuffer(), stored: 'jpeg', db: 'JPEG', display: 'JPG', alpha: false },
      { input: await still().png().toBuffer(), stored: 'png', db: 'PNG', display: 'PNG', alpha: true },
      { input: await still().webp().toBuffer(), stored: 'webp', db: 'WEBP', display: 'WebP', alpha: true },
      // L'extension ou le type MIME annoncés ne comptent pas : seul le contenu est examiné.
      { input: await still().avif().toBuffer(), stored: 'webp', db: 'WEBP', display: 'WebP', alpha: true, filename: 'photo.jpg' },
      { input: await (await holedImage()).gif().toBuffer(), stored: 'webp', db: 'WEBP', display: 'WebP', alpha: true },
    ];
    for (const item of cases) {
      const response = await upload(item.input, item.filename, 'image/png').expect(201);
      expect(response.body).toMatchObject({ format: item.display, type: 'IMAGE' });
      expect(response.body).not.toHaveProperty('animated');
      const { path, data } = written();
      expect(path).toMatch(new RegExp(`content-images[/\\\\][a-f0-9-]{36}\\.${item.stored}$`));
      expect(db.tx.media.create).toHaveBeenLastCalledWith({ data: expect.objectContaining({ format: item.db, sizeBytes: BigInt(data.length) }) });
      const metadata = await sharp(data).metadata();
      expect(metadata).toMatchObject({ format: item.stored, width: 64, height: 48, hasAlpha: item.alpha });
      expect(metadata.pages ?? 1).toBe(1);
    }
  });

  it('conserve la transparence d’un AVIF et reproduit sans perte un GIF fixe', async () => {
    const source = still(8, 8, { r: 200, g: 10, b: 10, alpha: 0 });
    await upload(await source.clone().avif().toBuffer()).expect(201);
    const avif = await sharp(written().data).raw().toBuffer();
    expect(avif[3]).toBe(0);
    const gifInput = await (await holedImage(8, 8)).gif().toBuffer();
    await upload(gifInput).expect(201);
    // WebP sans perte : pixels et transparence identiques à ceux du GIF décodé.
    expect(await sharp(written().data).ensureAlpha().raw().toBuffer()).toEqual(await sharp(gifInput).ensureAlpha().raw().toBuffer());
  });

  it('applique l’orientation EXIF et retire les métadonnées privées (EXIF, GPS, XMP)', async () => {
    const input = await still(64, 48, '#ffffff').jpeg()
      .withMetadata({ orientation: 6 })
      .withExifMerge({ IFD0: { Make: 'Téléphone' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '45/1 0/1 0/1' } })
      .withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/></x:xmpmeta>')
      .toBuffer();
    expect(await sharp(input).metadata()).toMatchObject({ orientation: 6, exif: expect.any(Buffer), xmp: expect.any(Buffer) });
    await upload(input).expect(201);
    const metadata = await sharp(written().data).metadata();
    // Orientation 6 : rotation de 90°, les dimensions sont inversées.
    expect(metadata).toMatchObject({ width: 48, height: 64 });
    expect(metadata.exif).toBeUndefined();
    expect(metadata.xmp).toBeUndefined();
    expect(metadata.iptc).toBeUndefined();
    expect(metadata.orientation).toBeUndefined();
  });

  it('convertit GIF et WebP animés en WebP animé sans perdre images, délais, répétition ni transparence', async () => {
    for (const format of ['gif', 'webp'] as const) {
      const response = await upload(await animation(format)).expect(201);
      expect(response.body).toMatchObject({ format: 'WebP', animated: true });
      const { path, data } = written();
      expect(path).toMatch(/\.webp$/);
      expect(db.tx.media.create).toHaveBeenLastCalledWith({ data: expect.objectContaining({ format: 'WEBP' }) });
      const metadata = await sharp(data).metadata();
      expect(metadata).toMatchObject({ format: 'webp', pages: 3, delay: [120, 120, 120], loop: 0, width: 20, height: 10, hasAlpha: true });
      // Ordre et contenu des images : la couleur de chaque image est conservée (encodage avec perte).
      const frames = await sharp(data, { animated: true }).raw().toBuffer();
      const pixel = (frame: number) => frames.subarray(frame * 20 * 10 * 4, frame * 20 * 10 * 4 + 4);
      expect(pixel(0)[0]).toBeLessThan(20);
      expect(Math.abs(pixel(1)[0] - 80)).toBeLessThan(20);
      expect(Math.abs(pixel(2)[0] - 160)).toBeLessThan(20);
    }
  });

  it('sert une miniature fixe pour une image animée', async () => {
    const animated = await sharp(await animation('gif'), { animated: true }).webp({ loop: 0, delay: [120, 120, 120] }).toBuffer();
    db.media.path = `content/${mediaId}.webp`;
    db.media.format = 'WEBP';
    vi.mocked(readStoredFile).mockResolvedValue(animated);
    const response = await api().get(`${adminUrl}/media/${mediaId}/thumbnail`).set('Authorization', adminToken)
      .buffer(true).parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      }).expect(200);
    expect(response.headers['content-type']).toBe('image/webp');
    const metadata = await sharp(response.body as Buffer).metadata();
    expect(metadata.pages ?? 1).toBe(1);
    expect(metadata).toMatchObject({ width: 20, height: 10 });
  });

  it('refuse les formats exclus et les fichiers vides, sans rien écrire', async () => {
    const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic\0\0\0\0mif1heic', 'latin1'), Buffer.alloc(16)]);
    expect((await upload(heic, 'IMG.HEIC', 'image/heic').expect(415)).body.message).toMatch(/Convertissez votre photographie en JPEG ou PNG/);
    const tiff = await still().tiff().toBuffer();
    expect((await upload(tiff, 'photo.jpg', 'image/jpeg').expect(415)).body.message).toMatch(/JPEG, PNG, WebP, AVIF ou GIF/);
    await upload(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'logo.png', 'image/png').expect(415);
    await upload(Buffer.alloc(0), 'vide.png', 'image/png').expect(400);
    expect(writeStoredFileDurably).not.toHaveBeenCalled();
    expect(db.tx.media.create).not.toHaveBeenCalled();
  });

  it('applique la limite de 20 Mio à l’envoi, à l’octet près', async () => {
    // 20 Mio exactement : accepté par Multer, puis refusé pour son contenu.
    await upload(Buffer.alloc(20 * mebibyte, 1)).expect(415);
    const tooLarge = await upload(Buffer.alloc(20 * mebibyte + 1, 1)).expect(413);
    expect(tooLarge.body.message).toBe('Fichier trop volumineux.');
    expect(writeStoredFileDurably).not.toHaveBeenCalled();
  });

  it('refuse une image dépassant 10 Mio après réencodage, sans enregistrement', async () => {
    // Bruit aléatoire : incompressible, le PNG réencodé dépasse 10 Mio.
    const noise = await sharp(randomBytes(2000 * 1800 * 3), { raw: { width: 2000, height: 1800, channels: 3 } }).png({ compressionLevel: 1 }).toBuffer();
    expect(noise.length).toBeLessThan(20 * mebibyte);
    const response = await upload(noise).expect(413);
    expect(response.body.message).toMatch(/dépasse 10 Mo après traitement/);
    expect(writeStoredFileDurably).not.toHaveBeenCalled();
  });

  it('remplace une image par une animation en gardant la référence du média', async () => {
    await api().post(`${adminUrl}/media/${mediaId}/replace`).set('Authorization', adminToken)
      .attach('image', await animation('gif'), { filename: 'nouveau.gif', contentType: 'image/gif' }).expect(204);
    expect(written().path).toMatch(/\.webp$/);
    expect(db.tx.media.update).toHaveBeenCalledWith({
      where: { id: mediaId },
      data: expect.objectContaining({ format: 'WEBP', path: expect.stringMatching(/^content\/[a-f0-9-]{36}\.webp$/) }),
    });
    // L'ancien fichier n'est supprimé qu'après la validation de la transaction.
    expect(unlink).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`${mediaId}\\.png$`)));
  });

  it('réserve l’import à la médiathèque aux administrateurs', async () => {
    await api().post(`${adminUrl}/media`).set('Authorization', memberToken)
      .field('nom', 'Image').field('alt', 'Texte').attach('image', await still().png().toBuffer(), 'a.png').expect(403);
    expect(writeStoredFileDurably).not.toHaveBeenCalled();
  });

  describe('Avatars (IMG-06)', () => {
    const avatar = (buffer: Buffer) =>
      api().post('/api/v1/profiles/me/avatar').set('Authorization', memberToken).attach('image', buffer, 'avatar.bin');

    it('accepte les images fixes, réduit à 512 pixels sans agrandir et retire les métadonnées', async () => {
      const inputs = [
        await still(1200, 800).jpeg().withExif({ IFD3: { GPSLatitudeRef: 'N' } }).toBuffer(),
        await still(1200, 800).png().toBuffer(),
        await still(1200, 800).webp().toBuffer(),
        await still(1200, 800).avif().toBuffer(),
        await still(1200, 800).gif().toBuffer(),
      ];
      for (const input of inputs) {
        await avatar(input).expect(200);
        const { path, data } = written();
        expect(path).toMatch(/avatars[/\\][a-f0-9-]{36}\.webp$/);
        const metadata = await sharp(data).metadata();
        expect(metadata).toMatchObject({ format: 'webp', width: 512, height: 341 });
        expect(metadata.exif).toBeUndefined();
      }
      await avatar(await still(100, 60).png().toBuffer()).expect(200);
      expect(await sharp(written().data).metadata()).toMatchObject({ width: 100, height: 60 });
      // Remplacement : l'ancien fichier d'avatar est supprimé après la transaction.
      expect(unlink).toHaveBeenCalledWith(expect.stringContaining(uuid(20)));
    });

    it('refuse animations, HEIC et dépassements, sans rien écrire', async () => {
      for (const format of ['gif', 'webp'] as const)
        expect((await avatar(await animation(format)).expect(415)).body.message).toMatch(/images fixes/);
      const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic\0\0\0\0mif1heic', 'latin1'), Buffer.alloc(16)]);
      expect((await avatar(heic).expect(415)).body.message).toMatch(/Convertissez/);
      expect((await avatar(await still(4001, 4000, '#fff').png({ compressionLevel: 9 }).toBuffer()).expect(422)).body.message).toContain('16 millions de pixels');
      await avatar(Buffer.alloc(10 * mebibyte + 1, 1)).expect(413);
      await avatar(Buffer.alloc(10 * mebibyte, 1)).expect(415);
      expect(writeStoredFileDurably).not.toHaveBeenCalled();
    });
  });
});
