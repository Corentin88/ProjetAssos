import { randomBytes } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { SessionService } from '../src/auth/session.service.js';
import { RuntimeConfig } from '../src/config/runtime.module.js';
import { configureHttp } from '../src/http.js';
import { PrismaService } from '../src/prisma/prisma.module.js';

const first = '00000000-0000-4000-a000-000000000001';
const second = '00000000-0000-4000-a000-000000000002';
const unknown = '00000000-0000-4000-a000-000000000003';
const admin = { userId: first, sessionId: second, role: 'ADMIN' };
const input = {
  title: ' Foyer rural ',
  description: 'Les activités du village',
  buttonLabel: 'Découvrir',
  buttonHref: '/association',
  imageIds: [first, second],
};
const coords = {
  adresse: '1 rue de la Mairie',
  codePostal: '88380',
  ville: 'Arches',
  telephone: '',
  email: '',
  latitude: '48.12',
  longitude: '6.53',
  horaires: '',
  facebook: '',
  instagram: '',
  youtube: '',
};
const endpoint = '/api/v1/admin/home-banner';
const publicEndpoint = '/api/v1/home-banner';
const locations = '/api/v1/admin/content/locations/search';
const association = '/api/v1/admin/association';

function storage() {
  type Slides = { create: { mediaId: string; position: number }[] };
  type BannerWrite = Partial<Omit<typeof input, 'imageIds'>> & {
    images?: Slides;
    buttonArticleId?: string | null;
    villagePhotoPosition?: number | null;
    defaultArticleCoverId?: string | null;
    photoSeconds?: number;
    featuredSeconds?: number;
  };
  type BannerMedia = { id: string; name: string; updatedAt: Date };
  type StoredBanner = Omit<BannerWrite, 'images'> & {
    images: { media: BannerMedia }[];
  };
  let banner: StoredBanner | null = null;
  const article = { slug: 'titre-originel', status: 'PUBLISHED' };
  const presentMedia = (id: string): BannerMedia => ({
    id,
    name: id,
    updatedAt: new Date(0),
  });
  const readBanner = () =>
    banner && {
      ...banner,
      buttonArticle: banner.buttonArticleId ? article : null,
      defaultArticleCover: banner.defaultArticleCoverId
        ? presentMedia(banner.defaultArticleCoverId)
        : null,
    };
  const prisma = {
    $queryRaw: vi.fn(
      ([sql]: TemplateStringsArray, ...values: { values?: string[] }[]) => {
        if (
          !sql.includes('SELECT id FROM media') ||
          !sql.includes('WHERE id IN')
        )
          return [];
        return (values[0]?.values ?? [])
          .filter((id) => [first, second].includes(id))
          .map((id) => ({ id }));
      },
    ),
    // Données communes du site : aucune page personnalisée, les textes d'origine sont publiés.
    pageText: { findMany: vi.fn(async () => []) },
    homeBanner: {
      findUnique: vi.fn(readBanner),
      upsert: vi.fn(
        ({ create, update }: { create: BannerWrite; update: BannerWrite }) => {
          const { images, ...fields } = banner ? update : create;
          const text = Object.fromEntries(
            Object.entries(fields).filter(([, value]) => value !== undefined),
          );
          banner = {
            photoSeconds: 6,
            featuredSeconds: 8,
            ...banner,
            ...text,
            images:
              images?.create.map(({ mediaId }) => ({
                media: presentMedia(mediaId),
              })) ??
              banner?.images ??
              [],
          };
          return readBanner();
        },
      ),
    },
    article: {
      findUnique: vi.fn(({ where }) =>
        where.id === first
          ? article
          : where.id === second
            ? { status: 'DRAFT' }
            : null,
      ),
      findMany: vi.fn(() => []),
      count: vi.fn(() => 0),
    },
    category: { findMany: vi.fn(() => []) },
    tag: { findMany: vi.fn(() => []) },
    homeBannerImage: { deleteMany: vi.fn() },
    activityLog: { create: vi.fn() },
    media: {
      count: vi.fn(() => 0),
      findMany: vi.fn(() => []),
      findFirst: vi.fn(() => ({
        id: first,
        type: 'IMAGE',
        path: 'content/image.webp',
      })),
      findUniqueOrThrow: vi.fn(() => ({
        _count: {
          defaultArticleCoverBanners: Number(
            banner?.defaultArticleCoverId === first,
          ),
          homeBannerImages:
            banner?.images.filter(({ media }) => media.id === first).length ??
            0,
        },
      })),
      delete: vi.fn(),
    },
    association: {
      findFirst: vi.fn(() => null),
      create: vi.fn(({ data }) => ({
        id: first,
        ...data,
        blocks: [],
        updatedAt: new Date(0),
      })),
    },
  };
  return {
    prisma,
    article,
    provider: {
      ...prisma,
      $transaction: (run: (tx: typeof prisma) => unknown) => run(prisma),
    },
  };
}

describe('Bannière et localisation (e2e HTTP)', () => {
  let app: INestApplication<App>;
  let db: ReturnType<typeof storage>;
  const api = () => request(app.getHttpServer());

  beforeEach(async () => {
    db = storage();
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(RuntimeConfig)
      .useValue({
        databaseUrl: new URL('postgresql://127.0.0.1/donnees-simulees'),
        jwtSecret: randomBytes(32).toString('base64url'),
        apiOrigin: 'http://localhost:3000',
        frontOrigin: 'http://localhost:5173',
      })
      .overrideProvider(PrismaService)
      .useValue(db.provider)
      .overrideProvider(SessionService)
      .useValue({
        authenticate: (header?: string) => {
          if (header === 'Bearer test-admin') return admin;
          if (header === 'Bearer test-user') return { ...admin, role: 'USER' };
          throw new UnauthorizedException();
        },
        assertLive: () => admin,
      })
      .compile();
    app = module.createNestApplication();
    configureHttp(app);
    await app.init();
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await app.close();
  });

  it('réserve les modifications et le géocodage aux administrateurs habilités', async () => {
    for (const [path, body] of [
      [endpoint, input],
      [association, { blocks: [], coordonnees: coords }],
    ] as const) {
      await api().patch(path).send(body).expect(401);
      await api()
        .patch(path)
        .auth('test-user', { type: 'bearer' })
        .send(body)
        .expect(403);
      await api()
        .patch(path)
        .auth('test-admin', { type: 'bearer' })
        .set('Origin', 'https://autre.example')
        .send(body)
        .expect(403);
    }
    await api().post(locations).send({ address: 'Arches' }).expect(401);
    await api()
      .post(locations)
      .auth('test-user', { type: 'bearer' })
      .send({ address: 'Arches' })
      .expect(403);
  });

  it('publie le texte et conserve l’ordre choisi, puis accepte une bannière sans média', async () => {
    await api().get(publicEndpoint).expect(200, { banner: null });
    const save = (imageIds: string[]) =>
      api()
        .patch(endpoint)
        .auth('test-admin', { type: 'bearer' })
        .send({ ...input, imageIds })
        .expect(200);
    const firstSave = await save([first, second]);
    expect(firstSave.body.banner).toMatchObject({
      title: 'Foyer rural',
      images: [{ id: first }, { id: second }],
    });
    const reordered = await save([second, first]);
    expect(reordered.body.banner.images).toMatchObject([
      { id: second },
      { id: first },
    ]);
    const single = await save([second]);
    expect(single.body.banner.images).toMatchObject([{ id: second }]);
    const empty = await save([]);
    db.prisma.homeBanner.upsert({
      create: {}, update: { villagePhotoPosition: 0 },
    });
    const reloaded = await api().get(publicEndpoint).expect(200);
    expect(reloaded.body.banner.images).toEqual([]);
    expect(empty.body.banner.images).toEqual([]);
    const editable = await api().get(endpoint).auth('test-admin', { type: 'bearer' }).expect(200);
    expect(editable.body.banner.images).toEqual([]);
    expect(db.prisma.media.delete).not.toHaveBeenCalled();
  });

  it('conserve les liens particuliers, résout les articles publiés et accepte un bouton masqué', async () => {
    const save = (buttonHref: string, buttonArticleId: string | null = null) =>
      api()
        .patch(endpoint)
        .auth('test-admin', { type: 'bearer' })
        .send({ ...input, buttonHref, buttonArticleId });
    for (const href of [
      '/contact',
      '/actualites?q=fete#resultats',
      'https://example.test/fete',
    ]) {
      await save(href).expect(200);
      expect((await api().get(publicEndpoint)).body.banner.buttonHref).toBe(
        href,
      );
    }
    await save('', second).expect(400);
    await save('/contact', first).expect(400);
    await save('', first).expect(200);
    expect((await api().get(publicEndpoint)).body.banner.buttonHref).toBe(
      '/actualites/titre-originel',
    );
    db.article.slug = 'nouveau-slug';
    expect((await api().get(publicEndpoint)).body.banner.buttonHref).toBe(
      '/actualites/nouveau-slug',
    );
    db.article.status = 'DRAFT';
    expect((await api().get(publicEndpoint)).body.banner.buttonHref).toBe('');
    const adminBanner = await api()
      .get(endpoint)
      .auth('test-admin', { type: 'bearer' })
      .expect(200);
    expect(adminBanner.body.banner.buttonArticleId).toBe(first);
    await api().get(endpoint).auth('test-user', { type: 'bearer' }).expect(403);
    await save('', first).expect(200);
    await save('').expect(200);
    expect((await api().get(publicEndpoint)).body.banner.buttonHref).toBe('');
  });

  it('valide les durées, enregistre le visuel par défaut et protège sa référence', async () => {
    const save = (body: object) =>
      api()
        .patch(endpoint)
        .auth('test-admin', { type: 'bearer' })
        .send({ ...input, ...body });
    const carousel = (displaySeconds: unknown, user = 'test-admin') =>
      api()
        .patch('/api/v1/admin/content/carousel')
        .auth(user, { type: 'bearer' })
        .send({ articleIds: [], displaySeconds });
    for (const seconds of [2, 16, 3.5, null, '6'])
      await save({ photoSeconds: seconds }).expect(400);
    for (const seconds of [4, 21, 5.5, null, '8'])
      await carousel(seconds).expect(400);
    await carousel(8, 'test-user').expect(403);
    await carousel(5).expect(204);
    await save({ photoSeconds: 3 }).expect(200);
    const withPhotos = (await api().get(publicEndpoint)).body.banner;
    expect(withPhotos.images.map((image: { id: string }) => image.id)).toEqual([
      first,
      second,
    ]);
    expect(withPhotos.photoSeconds).toBe(3);
    await save({
      photoSeconds: 15,
      imageIds: [],
      defaultArticleCoverId: first,
    }).expect(200);
    await carousel(20).expect(204);
    // Durée du carrousel sur l'accueil public, couverture par défaut dans les données communes.
    expect((await api().get('/api/v1/content/home').expect(200)).body.featuredSeconds).toBe(20);
    expect((await api().get('/api/v1/content/site').expect(200)).body.defaultArticleCoverId).toBe(first);
    expect((await api().get(publicEndpoint)).body.banner.photoSeconds).toBe(15);
    await api()
      .delete(`/api/v1/admin/content/media/${first}`)
      .auth('test-admin', { type: 'bearer' })
      .send({ confirmed: true })
      .expect(409);
    await save({ defaultArticleCoverId: unknown }).expect(400);
    await save({ defaultArticleCoverId: null }).expect(200);
    expect(
      (await api().get('/api/v1/content/site')).body.defaultArticleCoverId,
    ).toBeNull();
  });

  it('refuse les médias invalides et bloque la suppression d’une photo publiée', async () => {
    const save = (body: object) =>
      api().patch(endpoint).auth('test-admin', { type: 'bearer' }).send(body);
    await save({ ...input, imageIds: [first, first] }).expect(400);
    await save({ ...input, imageIds: [first, unknown] }).expect(400);
    await save({ ...input, buttonHref: '//autre.example' }).expect(400);
    expect(db.prisma.homeBanner.upsert).not.toHaveBeenCalled();
    await save(input).expect(200);
    await api()
      .delete(`/api/v1/admin/content/media/${first}`)
      .auth('test-admin', { type: 'bearer' })
      .send({ confirmed: true })
      .expect(409);
    expect(db.prisma.media.delete).not.toHaveBeenCalled();
  });

  it('renvoie les champs d’adresse IGN et accepte ensuite des coordonnées ajustées', async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          features: [
            {
              properties: {
                label: '1 rue de la Mairie 88380 Arches',
                name: '1 rue de la Mairie',
                postcode: '88380',
                city: 'Arches',
              },
              geometry: { coordinates: [6.52, 48.11] },
            },
            {
              properties: { label: 'Hors limites' },
              geometry: { coordinates: [200, 90] },
            },
          ],
        }),
      ),
    );
    vi.stubGlobal('fetch', fetch);
    const result = await api()
      .post(locations)
      .auth('test-admin', { type: 'bearer' })
      .send({ address: '1 rue de la Mairie Arches' })
      .expect(200);
    expect(result.body).toEqual([
      {
        label: '1 rue de la Mairie 88380 Arches',
        address: coords.adresse,
        postalCode: coords.codePostal,
        city: coords.ville,
        latitude: 48.11,
        longitude: 6.52,
      },
    ]);
    expect(fetch.mock.calls[0][0].searchParams.get('autocomplete')).toBe('0');
    const saved = await api()
      .patch(association)
      .auth('test-admin', { type: 'bearer' })
      .send({ blocks: [], coordonnees: coords })
      .expect(200);
    expect(saved.body.coordonnees).toMatchObject(coords);
  });
});
