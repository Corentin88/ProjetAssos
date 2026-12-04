import type { Prisma } from '../../generated/prisma/client.js';
import type { BlockDto } from './content.dto.js';
import { ContentInputError } from './content-input.error.js';
import type { LocationBlockDto, TrailBlockFieldsDto, TrailMapSettingsDto, TrailVisibilityDto } from './map-blocks.dto.js';
import type { Point } from './gpx-details.js';

type MapPreview = {
  segments: Point[][];
  enrichedAvailable?: boolean;
  elevationSource?: 'gpx' | 'ign' | 'mixed' | null;
};
export const defaultMapSettings: TrailMapSettingsDto = { slopes: true, profile: true, initialMode: 'classic' };
type PairedTrailMeasure = 'departure' | 'arrival' | 'elevationGain' | 'elevationLoss' | 'elevationMin' | 'elevationMax';
type StoredTrailVisibility = Omit<TrailVisibilityDto, PairedTrailMeasure>
  & Partial<Record<PairedTrailMeasure | 'dates' | 'elevation' | 'altitude', boolean>>;
type StoredTrail = TrailBlockFieldsDto & {
  visibility: StoredTrailVisibility;
  mapPreview: MapPreview | null;
  gpxMediaId: string | null;
  mapSettings?: TrailMapSettingsDto;
};
type StoredMapBlock =
  | { kind: 'randonnee'; trail: StoredTrail }
  | { kind: 'localisation'; location: LocationBlockDto };

export function trailVisibility(visibility: StoredTrailVisibility) {
  const { distance, duration, dates, elevation, altitude, difficulty, description, map, download,
    departure, arrival, elevationGain, elevationLoss, elevationMin, elevationMax } = visibility;
  // Les anciennes cases générales primaient sur les cases individuelles.
  return { distance, duration, difficulty, description, map, download,
    departure: dates !== false && departure !== false,
    arrival: dates !== false && arrival !== false,
    elevationGain: elevation !== false && elevationGain !== false,
    elevationLoss: elevation !== false && elevationLoss !== false,
    elevationMin: altitude !== false && elevationMin !== false,
    elevationMax: altitude !== false && elevationMax !== false,
  } satisfies TrailVisibilityDto;
}

export function mapBlockInput(block: BlockDto, position: number, mapPreview: MapPreview | null) {
  // Le discriminant JSON étend les blocs sans changer l’enum PostgreSQL.
  // La colonne media_id sert aux blocs Image et PDF. Le GPX garde sa référence dans les données du bloc.
  const base = { type: 'PARAGRAPH' as const, position };
  if (block.type === 'localisation' && block.location) {
    const { title, address, description, latitude, longitude } = block.location;
    return {
      ...base,
      data: { kind: 'localisation', location: {
        title: title.trim(), address: address.trim(), description: description.trim(),
        latitude: latitude ?? null, longitude: longitude ?? null,
      } } satisfies Prisma.InputJsonObject,
    };
  }
  if (block.type !== 'randonnee' || !block.trail || !block.visibility)
    throw new ContentInputError(`Bloc ${position + 1} : renseignez les informations du bloc.`);
  const mapSettings = block.mapSettings ?? defaultMapSettings;
  if (!mapSettings.slopes && mapSettings.initialMode === 'slopes')
    throw new ContentInputError(`Bloc ${position + 1} : autorisez les pentes en couleur ou choisissez le tracé classique.`);
  const { name, description, distance, durationSeconds, departureAt, arrivalAt, elevationGain, elevationLoss, elevationMin, elevationMax, difficulty } = block.trail;
  const departure = departureAt ? Date.parse(departureAt) : null;
  const arrival = arrivalAt ? Date.parse(arrivalAt) : null;
  if (Number.isNaN(departure) || Number.isNaN(arrival))
    throw new ContentInputError(`Bloc ${position + 1} : vérifiez les dates et heures du parcours.`);
  if (departure !== null && arrival !== null && arrival < departure)
    throw new ContentInputError(`Bloc ${position + 1} : l’arrivée doit suivre le départ.`);
  if (elevationMin != null && elevationMax != null && elevationMax < elevationMin)
    throw new ContentInputError(`Bloc ${position + 1} : l’altitude maximale doit être supérieure ou égale à l’altitude minimale.`);
  return {
    ...base,
    data: { kind: 'randonnee', trail: {
      name: name.trim(), description: description.trim(), distance: distance ?? null,
      durationSeconds: durationSeconds ?? null,
      departureAt: departure === null ? null : new Date(departure).toISOString(),
      arrivalAt: arrival === null ? null : new Date(arrival).toISOString(),
      elevationGain: elevationGain ?? null, elevationLoss: elevationLoss ?? null,
      elevationMin: elevationMin ?? null, elevationMax: elevationMax ?? null, difficulty: difficulty ?? null,
      visibility: trailVisibility(block.visibility),
      mapSettings: { slopes: mapSettings.slopes, profile: mapSettings.profile, initialMode: mapSettings.initialMode },
      mapPreview, gpxMediaId: block.mediaId ?? null,
    } } satisfies Prisma.InputJsonObject,
  };
}

/** Un bloc carte ou randonnée se reconnaît à type PARAGRAPH + data.kind ; tout autre PARAGRAPH est du texte. */
export function storedMapBlock(type: string, data: Prisma.JsonValue) {
  if (type !== 'PARAGRAPH' || !data || typeof data !== 'object' || Array.isArray(data)) return;
  if (data.kind === 'randonnee' || data.kind === 'localisation') return data as unknown as StoredMapBlock;
}

export function presentMapBlock(block: StoredMapBlock, id: string, admin: boolean) {
  if (block.kind === 'localisation') return { id, type: block.kind, location: block.location };
  const { mapPreview, gpxMediaId, mapSettings = defaultMapSettings } = block.trail;
  const trail = block.trail;
  const visibility = trailVisibility(trail.visibility);
  return {
    id,
    type: block.kind,
    mediaId: admin ? gpxMediaId ?? undefined : undefined,
    gpxAvailable: Boolean(gpxMediaId && mapPreview?.segments.some(segment => segment.length >= 2)),
    elevationSource: admin || visibility.map || visibility.elevationGain || visibility.elevationLoss
      || visibility.elevationMin || visibility.elevationMax ? mapPreview?.elevationSource : undefined,
    visibility,
    mapSettings,
    mapPreview: admin || visibility.map ? mapPreview : null,
    trail: {
      name: trail.name,
      description: admin || visibility.description ? trail.description : '',
      distance: admin || visibility.distance ? trail.distance : null,
      durationSeconds: admin || visibility.duration ? trail.durationSeconds ?? null : null,
      departureAt: admin || visibility.departure ? trail.departureAt : null,
      arrivalAt: admin || visibility.arrival ? trail.arrivalAt : null,
      elevationGain: admin || visibility.elevationGain ? trail.elevationGain : null,
      elevationLoss: admin || visibility.elevationLoss ? trail.elevationLoss : null,
      elevationMin: admin || visibility.elevationMin ? trail.elevationMin : null,
      elevationMax: admin || visibility.elevationMax ? trail.elevationMax : null,
      difficulty: admin || visibility.difficulty ? trail.difficulty : null,
    },
  };
}
