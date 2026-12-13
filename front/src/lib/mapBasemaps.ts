import type { TileLayerOptions } from 'leaflet'

export const mapZoom = { minZoom: 2, maxZoom: 19 }

export type MapTileSource = { label: string; url: string; options: TileLayerOptions }

type IgnTileSource = {
  layer: string
  matrixSet: string
  format: 'image/png' | 'image/jpeg'
  maxNativeZoom: number
  dataset: string
}

function ignTiles({ layer, matrixSet, format, maxNativeZoom, dataset }: IgnTileSource, credit = 'Géoplateforme') {
  return {
    url: 'https://data.geopf.fr/wmts?SERVICE=WMTS&VERSION=1.0.0&REQUEST=GetTile'
      + `&LAYER=${layer}&STYLE=normal&TILEMATRIXSET=${matrixSet}&FORMAT=${format}`
      + '&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
    options: {
      maxNativeZoom,
      attribution: `© <a href="https://cartes.gouv.fr/rechercher-une-donnee/dataset/${dataset}">IGN – ${credit}</a>`,
    },
  }
}

const osmAttribution = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'

export const mapBasemaps = {
  osm: {
    label: 'OpenStreetMap',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    options: {
      maxNativeZoom: 19,
      attribution: osmAttribution,
    },
  },
  ignPlan: {
    label: 'Plan IGN',
    ...ignTiles({
      layer: 'GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', matrixSet: 'PM_0_19', format: 'image/png',
      maxNativeZoom: 19, dataset: 'IGNF_PLAN-IGN',
    }),
  },
  ignAerial: {
    label: 'Vue aérienne IGN',
    ...ignTiles({
      layer: 'ORTHOIMAGERY.ORTHOPHOTOS', matrixSet: 'PM_0_19', format: 'image/jpeg',
      maxNativeZoom: 19, dataset: 'IGNF_BD-ORTHO',
    }),
  },
  openHikingMap: {
    label: 'OpenHikingMap',
    url: 'https://tile.openmaps.fr/openhikingmap/{z}/{x}/{y}.png',
    options: {
      maxNativeZoom: 18,
      attribution: '<a href="https://wiki.openstreetmap.org/wiki/OpenHikingMap">© OpenHikingMap</a> '
        + '<a href="https://openmaps.fr/donate">❤️ Donation</a> '
        + '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>',
    },
  },
} satisfies Record<string, MapTileSource>

export type MapBasemapId = keyof typeof mapBasemaps

export const mapBasemapIds = Object.keys(mapBasemaps) as MapBasemapId[]

function ignOverlay(source: IgnTileSource, label: string, options: TileLayerOptions): MapTileSource {
  const tiles = ignTiles(source, label)
  return {
    ...tiles, label,
    options: { ...tiles.options, ...options },
  }
}

export const ignPlanOverlays = {
  contours: ignOverlay({
    layer: 'ELEVATION.CONTOUR.LINE', matrixSet: 'PM_6_18', format: 'image/png',
    maxNativeZoom: 18, dataset: 'IGNF_COURBES-DE-NIVEAU',
  }, 'Courbes de niveau', { minZoom: 6, zIndex: 3, opacity: 0.7 }),
  relief: ignOverlay({
    layer: 'IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE.SHADOW', matrixSet: 'PM_0_18', format: 'image/png',
    maxNativeZoom: 18, dataset: 'IGNF_MNT-LIDAR-HD',
  }, 'Relief ombré', { zIndex: 2, opacity: 0.22 }),
}

export type IgnPlanOverlayId = keyof typeof ignPlanOverlays
export type IgnPlanOptions = Record<IgnPlanOverlayId, boolean>
export const ignPlanOverlayIds = Object.keys(ignPlanOverlays) as IgnPlanOverlayId[]

export type MapPreset = { basemap: MapBasemapId; planOptions: IgnPlanOptions }
export const mapPresets = {
  trail: { basemap: 'ignPlan', planOptions: { contours: true, relief: true } },
  location: { basemap: 'osm', planOptions: { contours: false, relief: false } },
} satisfies Record<'trail' | 'location', MapPreset>

/** Changer de fond conserve les options du Plan IGN, retrouvées si l’on y revient. */
export function withBasemap(layers: MapPreset, basemap: MapBasemapId): MapPreset {
  return { ...layers, basemap }
}

export function withToggledOverlay(layers: MapPreset, id: IgnPlanOverlayId): MapPreset {
  return { ...layers, planOptions: { ...layers.planOptions, [id]: !layers.planOptions[id] } }
}
