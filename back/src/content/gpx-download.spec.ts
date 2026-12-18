import { Readable } from 'node:stream';
import { NotFoundException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '../../generated/prisma/client.js';
import type { SessionService } from '../auth/session.service.js';
import type { PrismaService } from '../prisma/prisma.module.js';
import { openStoredFile, readStoredFile } from '../stored-file.js';
import { gpxDownloadName, TrailsService } from './trails.js';
import { pdfDisposition } from './pdf-document.js';

// Lecture simulée au niveau de stored-file : le test ne dépend pas des appels système sous-jacents.
vi.mock('../stored-file.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../stored-file.js')>()),
  openStoredFile: vi.fn(),
  readStoredFile: vi.fn(),
}));
// Le flux de l'original n'est créé que si le fichier déposé est servi tel quel.
const streamOriginal = vi.fn();

const id = '00000000-0000-4000-a000-000000000000';
function original(withAltitudes = false) {
  return Buffer.from('<gpx xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>' +
    `<trkpt lat="48" lon="7">${withAltitudes ? '<ele>348.83</ele>' : ''}</trkpt>` +
    `<trkpt lat="48.01" lon="7.02">${withAltitudes ? '<ele>432.93</ele>' : ''}</trkpt>` +
    '</trkseg></trk></gpx>');
}

function fixture(bytes: Buffer<ArrayBuffer>, elevations: Prisma.JsonValue, allowed = true, name = 'Lac vert.gpx') {
  streamOriginal.mockImplementation(() => Readable.from([bytes]));
  vi.mocked(readStoredFile).mockResolvedValue(bytes);
  vi.mocked(openStoredFile).mockResolvedValue({
    size: bytes.length,
    file: { createReadStream: streamOriginal, close: async () => {} },
  } as unknown as Awaited<ReturnType<typeof openStoredFile>>);
  const findFirst = vi.fn().mockResolvedValue(allowed
    ? { type: 'PARAGRAPH', data: { kind: 'randonnee', trail: { gpxMediaId: id } } }
    : null);
  const prisma = {
    articleBlock: { findFirst },
    media: { findFirst: vi.fn().mockResolvedValue({ path: `trails/${id}.gpx`, gpxElevations: elevations, name }) },
  } as unknown as PrismaService;
  const service = new TrailsService(prisma, {} as SessionService);
  return { service, findFirst };
}

async function download(service: TrailsService) {
  const { stream, size } = await service.download({ kind: 'article', id }, id);
  const chunks = await stream.toArray() as Buffer[];
  const downloaded = Buffer.concat(chunks);
  expect(downloaded.length).toBe(size);
  return downloaded;
}

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('Téléchargement automatique du GPX publié', () => {
  it('sert les altitudes originales complètes, même en présence d’un cache', async () => {
    const bytes = original(true);
    const { service } = fixture(bytes, [[0, 0, 500]]);
    expect(await download(service)).toEqual(bytes);
  });

  it('sert une variante enrichie valide sans appel IGN et préserve le fichier original', async () => {
    const bytes = original();
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const { service } = fixture(bytes, [[0, 0, 348.83], [0, 1, 432.93]]);
    const enriched = await download(service);
    expect(enriched.toString()).toContain('<ele>348.83</ele>');
    expect(enriched.toString()).toContain('<ele>432.93</ele>');
    expect(bytes).toEqual(original());
    expect(streamOriginal).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([null, [[0, 0, null]], [[0, 500, 348]], [[0, 0, 'invalide']], [[0, 0, 348], [0, 0, null]]])(
    'revient à l’original en cas de cache absent ou inutilisable (%j)',
    (elevations) => {
      const bytes = original();
      return expect(download(fixture(bytes, elevations).service)).resolves.toEqual(bytes);
    },
  );

  it('exige une version publiée avec le téléchargement activé avant de lire les fichiers', async () => {
    const { service, findFirst } = fixture(original(), [[0, 0, 348]], false);
    await expect(service.download({ kind: 'article', id }, id)).rejects.toBeInstanceOf(NotFoundException);
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id,
        version: { articleId: id, kind: 'PUBLISHED', article: { status: 'PUBLISHED' } },
        AND: expect.arrayContaining([{ data: { path: ['trail', 'visibility', 'download'], equals: true } }]),
      }),
    }));
    expect(readStoredFile).not.toHaveBeenCalled();
    expect(openStoredFile).not.toHaveBeenCalled();
  });
});

describe('Nom du GPX téléchargé', () => {
  it('reprend le nom actuel du média, pour l’original comme pour la variante enrichie', async () => {
    const { service } = fixture(original(true), null, true, '2026-11-03 9 Km Pres Francais.gpx');
    expect((await service.download({ kind: 'article', id }, id)).filename).toBe('2026-11-03 9 Km Pres Francais.gpx');
    const enriched = fixture(original(), [[0, 0, 348.83], [0, 1, 432.93]], true, 'Mon parcours renommé');
    expect((await enriched.service.download({ kind: 'article', id }, id)).filename).toBe('Mon parcours renommé.gpx');
  });

  it.each([
    ['lac_vert.gpx', 'lac_vert.gpx'],
    ['Mon_parcours.gpx', 'Mon_parcours.gpx'],
    ['Randonnée du Hohneck', 'Randonnée du Hohneck.gpx'],
    ['SORTIE.GPX', 'SORTIE.gpx'],
    ['double.gpx.GPX', 'double.gpx'],
    ['  espaces  .gpx  ', 'espaces.gpx'],
    ['../../etc/passwd', '.._.._etc_passwd.gpx'],
    ['a<b>c:d"e|f?g*h\\i', 'a_b_c_d_e_f_g_h_i.gpx'],
    ['ligne\r\nContent-Type: text/html', 'ligneContent-Type_ text_html.gpx'],
    ['fin.', 'fin.gpx'],
    ['CON', 'parcours.gpx'],
    ['nul.gpx', 'parcours.gpx'],
    ['.gpx', 'parcours.gpx'],
    ['\u0007', 'parcours.gpx'],
  ])('nettoie %j en %j', (name, expected) => {
    expect(gpxDownloadName(name)).toBe(expected);
  });

  it('borne la longueur et produit un en-tête sans retour à la ligne, en UTF-8', () => {
    expect(gpxDownloadName('é'.repeat(300))).toBe(`${'é'.repeat(200)}.gpx`);
    const header = pdfDisposition(gpxDownloadName('Été\r\nSet-Cookie: x=1'), true);
    expect(header).not.toMatch(/[\r\n]/);
    expect(header).toBe(`attachment; filename="_t_Set-Cookie_ x_1.gpx"; filename*=UTF-8''%C3%89t%C3%A9Set-Cookie_%20x%3D1.gpx`);
  });
});

describe('Carte publique du GPX', () => {
  it.each([
    { visibility: { dates: false, altitude: false }, profile: false, withTime: false, withElevation: false },
    { visibility: { departure: false, arrival: true, elevationMin: false, elevationMax: true }, profile: false, withTime: true, withElevation: true },
    { visibility: { departure: false, arrival: false, elevationMin: false, elevationMax: false }, profile: true, withTime: false, withElevation: true },
  ])('adapte les données interactives à la visibilité et au profil (%j)', async ({ visibility, profile, withTime, withElevation }) => {
    const time = '2026-04-04T09:00:00.000Z';
    const bytes = Buffer.from(original(true).toString().replace('</ele></trkpt>', `</ele><time>${time}</time></trkpt>`));
    const { service, findFirst } = fixture(bytes, null);
    findFirst.mockResolvedValue({ type: 'PARAGRAPH', data: { kind: 'randonnee', trail: {
      gpxMediaId: id, visibility: { ...visibility, map: true, download: false },
      mapSettings: { profile, slopes: false, initialMode: 'classic' },
    } } });
    const { samples } = await service.map({ kind: 'article', id }, id);
    expect(samples[0][0]).toMatchObject({ time: withTime ? time : null, elevation: withElevation ? 348.83 : null });
  });

  it('partage l’analyse du fichier entre affichages, mais revérifie la publication à chaque requête', async () => {
    const { service, findFirst } = fixture(original(true), null);
    findFirst.mockResolvedValue({ type: 'PARAGRAPH', data: { kind: 'randonnee', trail: {
      gpxMediaId: id, visibility: { map: true, download: true, dates: true, altitude: true },
    } } });
    const [first, second] = await Promise.all([service.map({ kind: 'article', id }, id), service.map({ kind: 'article', id }, id)]);
    expect(second).toEqual(first);
    await service.map({ kind: 'article', id }, id);
    expect(readStoredFile).toHaveBeenCalledTimes(1);
    expect(findFirst).toHaveBeenCalledTimes(3);
    findFirst.mockResolvedValue(null);
    await expect(service.map({ kind: 'article', id }, id)).rejects.toBeInstanceOf(NotFoundException);
  });
});
