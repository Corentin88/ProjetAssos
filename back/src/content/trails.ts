import { createHash, randomUUID } from 'node:crypto';
import { mkdir, unlink } from 'node:fs/promises';
import { Readable } from 'node:stream';
import {
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  IsEnum,
  IsInt,
  IsNumber,
  isISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { SaxesParser } from 'saxes';
import { Prisma, TrailDifficulty } from '../../generated/prisma/client.js';
import { SessionService } from '../auth/session.service.js';
import type { Principal } from '../auth/session.service.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { openStoredFile, readStoredFile, writeStoredFileDurably } from '../stored-file.js';
import { storedFilePath, trailsStorageDirectory } from '../storage-paths.js';
import { lockAdmin } from '../auth/admin-lock.js';
import { contentLog, lockMediaFolder } from './content.shared.js';
import type { BlockOwner } from './content.shared.js';
import { ContentInputError } from './content-input.error.js';
import { describeGpx, sampleGpx } from './gpx-details.js';
import type { GpxPoint } from './gpx-details.js';
import { defaultMapSettings, storedMapBlock, trailVisibility } from './map-blocks.js';
import { lookupElevations, mergeElevations } from './ign-altimetry.js';
import type { ElevationAnchor } from './ign-altimetry.js';
import { assertMediaNameFree, mediaNameConflict, mediaNameIndex, violatesIndex } from './media-names.js';
import { decodeFilename } from './pdf-document.js';

export class TrailDto {
  @IsString() @MaxLength(255) name: string;
  @IsString() @MaxLength(4000) description: string;
  @IsNumber() @Min(0) distance: number;
  @IsNumber() @Min(0) elevationGain: number;
  @IsNumber() @Min(0) elevationLoss: number;
  @IsInt() @Min(0) @Max(2147483647) duration: number;
  @IsEnum(TrailDifficulty) difficulty: TrailDifficulty;
  @IsUUID() gpxMediaId: string;
}

/** Nom affiché facultatif d'un GPX importé ; à défaut, le nom du fichier est repris. */
export class GpxUploadDto {
  @IsOptional() @IsString() @MaxLength(255) nom?: string;
}

export const gpxSizeLimit = 5 * 1024 * 1024;

/**
 * Nom de téléchargement d'un GPX, tiré du nom actuel du média (renommage compris). Le résultat est un nom de
 * fichier valide sous Windows : sans caractère de contrôle, séparateur de chemin ni caractère réservé, sans point
 * ni espace final, hors noms réservés (CON, NUL…), avec une seule extension .gpx. Accents et espaces sont conservés ;
 * l'en-tête Content-Disposition est ensuite encodé par pdfDisposition (repli ASCII et filename* UTF-8).
 */
export function gpxDownloadName(name: string) {
  // Découpage par point de code : la limite ne coupe jamais un caractère accentué en deux.
  const base = Array.from(name
    .replace(/\p{Cc}/gu, '')
    .replace(/[<>:"/\\|?*]/g, '_')
    .trim())
    .slice(0, 200).join('')
    .replace(/(?:\.gpx)+$/i, '')
    .replace(/[. ]+$/, '');
  return `${!base || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?$/i.test(base) ? 'parcours' : base}.gpx`;
}
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
const pointPaths = ['gpx/trk/trkseg/trkpt', 'gpx/rte/rtept'];
const namePaths = ['gpx/trk/name', 'gpx/rte/name', 'gpx/metadata/name', 'gpx/name'];
const gpxDecimal = new Intl.NumberFormat('en-US', { useGrouping: false, maximumSignificantDigits: 17 });

function parseTrack(file: Buffer) {
  try {
    const parser = new SaxesParser({ xmlns: true });
    const path: string[] = [];
    const segments: GpxPoint[][] = [];
    let segment: GpxPoint[] | undefined;
    const names = new Map<string, string>();
    // Informations présentes dans les octets d'origine mais absentes de la carte publique (données personnelles possibles).
    const metadata = { times: false, author: false, creator: '', waypoints: 0, notes: false, extensions: false };
    let content = '';
    let namespace = '';
    parser.on('error', (error) => {
      throw error;
    });
    parser.on('doctype', () => {
      throw new Error();
    });
    parser.on('processinginstruction', () => {
      throw new Error();
    });
    parser.on('opentag', (tag) => {
      if (path.length >= 64) throw new Error();
      path.push(path.length === 0 || tag.uri === namespace ? tag.local : '');
      if (path.length === 1) {
        namespace = tag.uri;
        if (
          tag.local !== 'gpx' ||
          ![
            'http://www.topografix.com/GPX/1/0',
            'http://www.topografix.com/GPX/1/1',
          ].includes(namespace)
        )
          throw new Error();
      }
      const location = path.join('/');
      if (namePaths.includes(location) || pointPaths.some(point => location === point + '/ele' || location === point + '/time'))
        content = '';
      if (tag.uri !== namespace) return;
      if (path.length === 1)
        metadata.creator = Array.from(tag.attributes.creator?.value.trim() ?? '').slice(0, 80).join('');
      if (location === 'gpx/wpt') metadata.waypoints++;
      if (tag.local === 'time') metadata.times = true;
      if (location === 'gpx/metadata/author' || location === 'gpx/author' || location === 'gpx/email') metadata.author = true;
      if (['desc', 'cmt', 'src', 'link', 'url', 'keywords', 'copyright'].includes(tag.local)) metadata.notes = true;
      if (tag.local === 'extensions') metadata.extensions = true;
      if (location === 'gpx/trk/trkseg' || location === 'gpx/rte') segment = [];
      if (
        segment &&
        pointPaths.includes(location)
      ) {
        const lat = tag.attributes.lat?.value;
        const lon = tag.attributes.lon?.value;
        if (
          !lat ||
          !lon ||
          !decimal.test(lat.trim()) ||
          !decimal.test(lon.trim())
        )
          throw new Error();
        const point: GpxPoint['coordinates'] = [Number(lat), Number(lon)];
        if (
          !point.every(Number.isFinite) ||
          Math.abs(point[0]) > 90 ||
          Math.abs(point[1]) > 180
        )
          throw new Error();
        segment.push({ coordinates: point });
      }
    });
    const captureText = (value: string) => {
      const location = path.join('/');
      if (namePaths.includes(location) || pointPaths.some(point => location === point + '/ele' || location === point + '/time'))
        content += value.slice(0, Math.max(0, 1024 - content.length));
    };
    parser.on('text', captureText);
    parser.on('cdata', captureText);
    parser.on('closetag', (tag) => {
      const location = path.join('/');
      if (namePaths.includes(location) && content.trim() && !names.has(location))
        names.set(location, Array.from(content.trim()).slice(0, 255).join(''));
      const point = segment?.at(-1);
      if (point && pointPaths.some(path => location === path + '/ele')) {
        const raw = content.trim();
        const elevation = Number(raw);
        if (decimal.test(raw) && Math.abs(elevation) <= 12_000) point.elevation = elevation;
      }
      if (point && pointPaths.some(path => location === path + '/time')) {
        const raw = content.trim();
        const time = Date.parse(raw);
        if (/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/i.test(raw)
          && isISO8601(raw, { strict: true, strictSeparator: true })
          && Number.isFinite(time)) point.time = time;
      }
      if (
        tag.uri === namespace &&
        (location === 'gpx/trk/trkseg' || location === 'gpx/rte')
      ) {
        if (segment?.length) segments.push(segment);
        segment = undefined;
      }
      path.pop();
    });
    parser
      .write(new TextDecoder('utf-8', { fatal: true }).decode(file))
      .close();
    const drawable = segments.filter(points => points.length >= 2);
    if (!drawable.length) throw new Error();
    return { name: namePaths.map(path => names.get(path)).find(Boolean) ?? '', segments, metadata };
  } catch {
    throw new ContentInputError('Sélectionnez un fichier GPX valide contenant un tracé ou un itinéraire d’au moins deux points.');
  }
}

function hasMissingElevations(segments: GpxPoint[][]) {
  return segments.some(segment => segment.some(point => point.elevation === undefined));
}

function trackPreview(track: ReturnType<typeof parseTrack>, interactive: boolean, anchors?: ElevationAnchor[], failed = false) {
    const segments = anchors ? mergeElevations(track.segments, anchors) : track.segments;
    const drawable = segments.filter(points => points.length >= 2);
    const missing = hasMissingElevations(segments);
    const fromIgn = anchors?.some(anchor => anchor[2] !== null) ?? false;
    const fromGpx = track.segments.some(segment => segment.some(point => point.elevation !== undefined));
    // La carte reçoit un tracé simplifié, sans métadonnées ni fichier d’origine.
    const segmentStride = Math.ceil(drawable.length / 160);
    const selection = drawable.filter(
      (_points, index) => index % segmentStride === 0,
    );
    const stride = Math.ceil(
      selection.reduce((sum, points) => sum + points.length, 0) / 400,
    );
    return {
      segments: selection.map((points) =>
        points.filter(
          (_point, index) =>
            index % stride === 0 || index === points.length - 1,
        ).map(point => point.coordinates),
      ),
      details: describeGpx(track.name, segments),
      samples: interactive ? sampleGpx(segments) : [],
      elevationSource: fromIgn ? fromGpx ? 'mixed' as const : 'ign' as const : fromGpx ? 'gpx' as const : null,
      enrichment: failed ? 'failed' as const : !missing ? 'complete' as const : anchors ? 'partial' as const : 'pending' as const,
      enrichedAvailable: fromIgn,
      // Résumé réservé à l'administration : la carte publique n'en transmet rien.
      fileMetadata: track.metadata,
    };
}

export function parseGpx(file: Buffer, interactive = true) {
  return trackPreview(parseTrack(file), interactive);
}

export function parseGpxUpload(file?: Buffer) {
  if (!file?.length || file.length > gpxSizeLimit)
    throw new ContentInputError('Sélectionnez un fichier GPX de 5 Mio maximum.');
  return parseGpx(file);
}

export const gpxLibrary = {
  type: 'GPX',
  format: 'GPX',
  path: { startsWith: 'trails/' },
} satisfies Prisma.MediaWhereInput;

const gpxBlocks = {
  type: 'PARAGRAPH',
  data: { path: ['kind'], equals: 'randonnee' },
} satisfies Prisma.ArticleBlockWhereInput & Prisma.AssociationBlockWhereInput;

export function gpxBlockUsage(tx: Prisma.TransactionClient, id: string) {
  return tx.articleBlock.count({
    where: { AND: [gpxBlocks, { data: { path: ['trail', 'gpxMediaId'], equals: id } }] },
  });
}

/** Blocs Randonnée de la page Association utilisant ce GPX (référence JSON, comme pour les articles). */
export function gpxAssociationUsage(tx: Prisma.TransactionClient, id: string) {
  return tx.associationBlock.count({
    where: { AND: [gpxBlocks, { data: { path: ['trail', 'gpxMediaId'], equals: id } }] },
  });
}

export function gpxPath(key: string) {
  const path = storedFilePath('trails', key);
  if (!path) throw new NotFoundException();
  return path;
}

@Injectable()
export class TrailsService {
  private readonly pending = new Map<string, Promise<Awaited<ReturnType<TrailsService['enrichTrack']>>>>();
  // Analyses récentes des cartes publiques. Un fichier GPX n'est jamais réécrit sous le même chemin.
  private readonly publicPreviews = new Map<string, Promise<Awaited<ReturnType<TrailsService['readPreview']>>>>();
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
  ) {}

  async list() {
    const files = await this.prisma.media.findMany({
      where: gpxLibrary,
      select: {
        id: true,
        name: true,
        sizeBytes: true,
        _count: { select: { trails: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    const blocks = await this.prisma.$queryRaw<{ id: string | null; count: bigint }[]>`
      SELECT data #>> '{trail,gpxMediaId}' AS id, COUNT(*) AS count
      FROM article_blocks
      WHERE type = 'PARAGRAPH' AND data ->> 'kind' = 'randonnee'
      GROUP BY 1
    `;
    const usages = new Map(blocks.map(({ id, count }) => [id, Number(count)]));
    return files.map((file) => ({
      id: file.id,
      nom: file.name,
      tailleKo: Math.max(1, Math.round(Number(file.sizeBytes) / 1024)),
      usages: file._count.trails + (usages.get(file.id) ?? 0),
    }));
  }

  async upload(actor: Principal, file?: Buffer, originalName?: string, folderId?: string, displayName?: string) {
    const data = file ?? Buffer.alloc(0);
    const original = parseGpxUpload(data);
    // Nom saisi dans l'import, sinon nom du fichier (décodé comme pour les PDF : UTF-8 transmis en Latin-1).
    const name = Array.from((displayName?.trim() || decodeFilename(originalName ?? '').split(/[/\\]/).at(-1) || '')
      .replace(/\p{Cc}/gu, '')
      .trim())
      .slice(0, 255).join('') || 'Parcours GPX';
    // Nom déjà pris : refus avant l'écriture du fichier et l'enrichissement IGN.
    await assertMediaNameFree(this.prisma, name, folderId);
    const path = `trails/${randomUUID()}.gpx`;
    await mkdir(trailsStorageDirectory, { recursive: true, mode: 0o700 });
    await writeStoredFileDurably(gpxPath(path), data);
    let media: { id: string; name: string; folderId: string | null; createdAt: Date };
    try {
      media = await this.prisma.$transaction(async (tx) => {
        await lockAdmin(tx, this.sessions, actor);
        await lockMediaFolder(tx, folderId);
        await assertMediaNameFree(tx, name, folderId);
        const media = await tx.media.create({
          data: {
            name,
            type: 'GPX',
            format: 'GPX',
            path,
            sizeBytes: BigInt(data.length),
            folderId,
          },
        });
        await contentLog(
          tx,
          actor.userId,
          'MEDIA',
          media.id,
          'CREATE',
          'Fichier GPX importé.',
        );
        return media;
      });
    } catch (error) {
      const stored = await this.prisma.media
        .findUnique({ where: { path } })
        .catch(() => undefined);
      if (stored === null) await unlink(gpxPath(path)).catch(() => {});
      if (violatesIndex(error, mediaNameIndex)) throw await mediaNameConflict(this.prisma, name, folderId);
      throw error;
    }
    const preview = original.enrichment === 'pending' ? await this.enrich(actor, media.id) : original;
    return {
      id: media.id, preview,
      media: { id: media.id, nom: media.name, folderId: media.folderId, createdAt: media.createdAt,
        type: 'GPX' as const, tailleKo: Math.max(1, Math.round(data.length / 1024)) },
    };
  }

  async preview(id: string) {
    const media = await this.prisma.media.findFirst({
      where: { id, ...gpxLibrary },
      select: { path: true, gpxElevations: true },
    });
    if (!media) throw new NotFoundException();
    return this.readPreview(media.path, media.gpxElevations);
  }

  async enrich(actor: Principal, id: string) {
    await this.prisma.$transaction(tx => lockAdmin(tx, this.sessions, actor));
    const existing = this.pending.get(id);
    if (existing) return existing;
    if (this.pending.size >= 4) {
      const preview = await this.preview(id);
      return { ...preview, enrichment: 'failed' as const };
    }
    const task = this.enrichTrack(id).finally(() => this.pending.delete(id));
    this.pending.set(id, task);
    return task;
  }

  private async enrichTrack(id: string) {
    const media = await this.prisma.media.findFirst({
      where: { id, ...gpxLibrary }, select: { path: true, gpxElevations: true },
    });
    if (!media) throw new NotFoundException();
    const track = await this.readTrack(media.path);
    const previous = media.gpxElevations as ElevationAnchor[] | null;
    const current = trackPreview(track, true, previous ?? undefined);
    if (current.enrichment === 'complete') return current;
    try {
      const anchors = await lookupElevations(track.segments);
      const preview = trackPreview(track, true, anchors);
      if (previous && previous.filter(anchor => anchor[2] !== null).length > anchors.filter(anchor => anchor[2] !== null).length)
        return { ...current, enrichment: 'partial' as const };
      await this.prisma.media.updateMany({ where: { id, ...gpxLibrary }, data: { gpxElevations: anchors } });
      return preview;
    } catch {
      return { ...current, enrichment: 'failed' as const };
    }
  }

  private async readTrack(path: string) {
    const file = await readStoredFile(gpxPath(path), gpxSizeLimit).catch(() => {
      throw new ContentInputError('Le fichier GPX est indisponible. Sélectionnez un autre fichier.');
    });
    return parseTrack(file);
  }

  /**
   * La carte publique est anonyme : sans cache, chaque affichage relit et analyse jusqu'à 5 Mio de XML.
   * Les visiteurs simultanés partagent une seule analyse. La clé inclut les altitudes IGN enregistrées.
   * La publication et la visibilité restent vérifiées en base avant chaque lecture du cache.
   */
  private cachedPreview(path: string, elevations: Prisma.JsonValue) {
    const key = `${path}:${createHash('sha256').update(JSON.stringify(elevations ?? null)).digest('base64url')}`;
    let preview = this.publicPreviews.get(key);
    if (preview) this.publicPreviews.delete(key);
    else {
      preview = this.readPreview(path, elevations);
      preview.catch(() => this.publicPreviews.delete(key));
    }
    this.publicPreviews.set(key, preview);
    while (this.publicPreviews.size > 8) this.publicPreviews.delete(this.publicPreviews.keys().next().value!);
    return preview;
  }

  private async readPreview(path: string, elevations: Prisma.JsonValue, interactive = true) {
    return trackPreview(await this.readTrack(path), interactive, (elevations as ElevationAnchor[] | null) ?? undefined);
  }

  async blockPreview(tx: Prisma.TransactionClient, mediaId: string) {
    const media = await tx.media.findFirst({
      where: { id: mediaId, ...gpxLibrary },
    });
    if (!media) throw new ContentInputError('Le fichier GPX est indisponible. Sélectionnez un autre fichier.');
    // Le GPX d'un bloc randonnée est référencé dans le JSON du bloc, sans clé étrangère. Ce verrou partagé
    // bloque la suppression du média (FOR UPDATE dans MediaService.delete) jusqu'au commit de l'article ;
    // si la suppression a gagné, la ligne a disparu et l'enregistrement est refusé.
    const locked = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM media WHERE id = ${media.id}::uuid FOR KEY SHARE`;
    if (!locked.length) throw new ContentInputError('Le fichier GPX est indisponible. Sélectionnez un autre fichier.');
    const { segments, enrichedAvailable, elevationSource } = await this.readPreview(media.path, media.gpxElevations, false);
    return { segments, enrichedAvailable, elevationSource };
  }

  async data(tx: Prisma.TransactionClient, trail: TrailDto) {
    if (!trail.name.trim()) throw new ContentInputError('Renseignez le nom du parcours.');
    return {
      name: trail.name.trim(),
      description: trail.description.trim(),
      distance: trail.distance,
      elevationGain: trail.elevationGain,
      elevationLoss: trail.elevationLoss,
      duration: trail.duration,
      difficulty: trail.difficulty,
      gpxMediaId: trail.gpxMediaId,
      mapPreview: await this.blockPreview(tx, trail.gpxMediaId),
    };
  }

  async download(owner: BlockOwner, blockId?: string) {
    const { path, elevations, name } = await this.publishedTrail(owner, blockId, 'download');
    const enriched = await this.enrichedDownload(path, elevations);
    const file = enriched ? { stream: Readable.from([enriched]), size: enriched.length } : await this.openDownload(path);
    return { ...file, filename: gpxDownloadName(name) };
  }

  private async enrichedDownload(path: string, elevations: Prisma.JsonValue) {
    if (!Array.isArray(elevations) || !elevations.length) return;
    const track = await this.readTrack(path).catch(() => undefined);
    if (!track || !hasMissingElevations(track.segments)) return;
    const anchors: ElevationAnchor[] = [];
    for (const entry of elevations) {
      if (!Array.isArray(entry) || entry.length !== 3) return;
      const [segment, point, metres] = entry;
      if (
        typeof segment !== 'number' || !Number.isInteger(segment) ||
        typeof point !== 'number' || !Number.isInteger(point) || !track.segments[segment]?.[point] ||
        (metres !== null && (typeof metres !== 'number' || !Number.isFinite(metres) || Math.abs(metres) > 12_000))
      ) return;
      anchors.push([segment, point, metres]);
    }
    // Une réponse vide, hors couverture ou sans mesure ajoutée laisse l’original en téléchargement.
    const enriched = mergeElevations(track.segments, anchors);
    const hasAddedAltitude = enriched.some((segment, index) => segment.some((point, position) =>
      point.elevation !== undefined && track.segments[index][position].elevation === undefined,
    ));
    if (!hasAddedAltitude) return;
    const segments = enriched.map(segment =>
      '<trkseg>' + segment.map(({ coordinates: [lat, lon], elevation, time }) =>
        `<trkpt lat="${gpxDecimal.format(lat)}" lon="${gpxDecimal.format(lon)}">` +
        (elevation === undefined ? '' : `<ele>${gpxDecimal.format(elevation)}</ele>`) +
        (time === undefined ? '' : `<time>${new Date(time).toISOString()}</time>`) + '</trkpt>',
      ).join('') + '</trkseg>',
    ).join('');
    return Buffer.from('<?xml version="1.0" encoding="UTF-8"?>' +
      '<gpx version="1.1" creator="ProjetAssos" xmlns="http://www.topografix.com/GPX/1/1">' +
      '<metadata><desc>Altitudes du GPX complétées par le modèle IGN RGE ALTI.</desc></metadata>' +
      `<trk>${segments}</trk></gpx>`);
  }

  async map(owner: BlockOwner, blockId?: string) {
    const { path, trail, elevations } = await this.publishedTrail(owner, blockId, 'map');
    const { samples } = await this.cachedPreview(path, elevations);
    const settings = trail?.mapSettings ?? defaultMapSettings;
    const visibility = trail && trailVisibility(trail.visibility);
    const withElevation = !visibility || settings.profile || visibility.elevationMin || visibility.elevationMax;
    const withTimes = !visibility || visibility.departure || visibility.arrival;
    return { samples: samples.map(segment => segment.map(point => ({
      ...point,
      elevation: withElevation ? point.elevation : null,
      elevationBreak: withElevation && point.elevationBreak,
      time: withTimes ? point.time : null,
      slope: settings.slopes ? point.slope : null,
    }))) };
  }

  /**
   * GPX d'un bloc publié : bloc Randonnée d'un article publié ou de la page Association (publique dès
   * son enregistrement), ou parcours historique d'un article (sans bloc). L'accès demandé doit être
   * autorisé par les réglages de visibilité du bloc.
   */
  private async publishedTrail(owner: BlockOwner, blockId: string | undefined, access: 'map' | 'download') {
    const version = (articleId: string) => ({
      articleId,
      kind: 'PUBLISHED',
      article: { status: 'PUBLISHED' },
    }) satisfies Prisma.ArticleVersionWhereInput;
    if (blockId) {
      const where = {
        id: blockId,
        AND: [
          gpxBlocks,
          { data: { path: ['trail', 'visibility', access], equals: true } },
        ],
      };
      const block = owner.kind === 'article'
        ? await this.prisma.articleBlock.findFirst({ where: { ...where, version: version(owner.id) }, select: { type: true, data: true } })
        : await this.prisma.associationBlock.findFirst({ where, select: { type: true, data: true } });
      const mapBlock = block && storedMapBlock(block.type, block.data);
      if (mapBlock?.kind !== 'randonnee' || !mapBlock.trail.gpxMediaId) throw new NotFoundException();
      const media = await this.prisma.media.findFirst({
        where: { id: mapBlock.trail.gpxMediaId, ...gpxLibrary },
        select: { path: true, gpxElevations: true, name: true },
      });
      if (!media) throw new NotFoundException();
      return {
        path: media.path,
        name: media.name,
        trail: mapBlock.trail,
        elevations: access === 'download' || mapBlock.trail.mapPreview?.enrichedAvailable ? media.gpxElevations : null,
      };
    }
    // Parcours historique rattaché à la version d'article : la page Association n'en a pas.
    if (owner.kind !== 'article') throw new NotFoundException();
    const trail = await this.prisma.trail.findFirst({
      where: {
        version: version(owner.id),
        gpxMedia: gpxLibrary,
      },
      include: { gpxMedia: { select: { path: true, gpxElevations: true, name: true } } },
    });
    if (!trail) throw new NotFoundException();
    return { path: trail.gpxMedia.path, name: trail.gpxMedia.name, elevations: trail.gpxMedia.gpxElevations };
  }

  private async openDownload(path: string | undefined) {
    if (!path) throw new NotFoundException();
    const { file, size } = await openStoredFile(gpxPath(path), gpxSizeLimit).catch(() => {
      throw new NotFoundException();
    });
    return { stream: file.createReadStream(), size };
  }
}
