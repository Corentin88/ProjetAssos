import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ignPlanOverlays, mapBasemapIds, mapBasemaps, mapPresets, mapZoom, withBasemap, withToggledOverlay } from '../src/lib/mapBasemaps.ts'

test('propose les quatre fonds attendus et les valeurs initiales propres aux blocs', () => {
  assert.deepEqual(mapBasemapIds.map(id => mapBasemaps[id].label), ['OpenStreetMap', 'Plan IGN', 'Vue aérienne IGN', 'OpenHikingMap'])
  assert.deepEqual(mapPresets, {
    trail: { basemap: 'ignPlan', planOptions: { contours: true, relief: true } },
    location: { basemap: 'osm', planOptions: { contours: false, relief: false } },
  })
  assert.equal(mapBasemaps.osm.url, 'https://tile.openstreetmap.org/{z}/{x}/{y}.png')
  assert.match(mapBasemaps.osm.options.attribution, /www\.openstreetmap\.org\/copyright/)
  assert.deepEqual(mapZoom, { minZoom: 2, maxZoom: 19 })
  assert.deepEqual(mapBasemapIds.map(id => mapBasemaps[id].options.maxNativeZoom), [19, 19, 19, 18])
})

test('OpenHikingMap utilise le service public et les trois liens obligatoires', () => {
  const { url, options } = mapBasemaps.openHikingMap
  assert.equal(url, 'https://tile.openmaps.fr/openhikingmap/{z}/{x}/{y}.png')
  for (const link of ['https://wiki.openstreetmap.org/wiki/OpenHikingMap', 'https://openmaps.fr/donate', 'https://www.openstreetmap.org/copyright']) {
    assert.ok(options.attribution.includes(link))
  }
})

test('construit une requête WMTS conforme pour chaque couche IGN', () => {
  for (const [source, layer, matrix, format, dataset] of [
    [mapBasemaps.ignPlan, 'GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', 'PM_0_19', 'image/png', 'IGNF_PLAN-IGN'],
    [mapBasemaps.ignAerial, 'ORTHOIMAGERY.ORTHOPHOTOS', 'PM_0_19', 'image/jpeg', 'IGNF_BD-ORTHO'],
    [ignPlanOverlays.contours, 'ELEVATION.CONTOUR.LINE', 'PM_6_18', 'image/png', 'IGNF_COURBES-DE-NIVEAU'],
    [ignPlanOverlays.relief, 'IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE.SHADOW', 'PM_0_18', 'image/png', 'IGNF_MNT-LIDAR-HD'],
  ]) {
    const url = new URL(source.url.replace('{z}', '15').replace('{y}', '11374').replace('{x}', '16978'))
    assert.equal(url.origin + url.pathname, 'https://data.geopf.fr/wmts')
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      SERVICE: 'WMTS', VERSION: '1.0.0', REQUEST: 'GetTile', LAYER: layer, STYLE: 'normal',
      TILEMATRIXSET: matrix, FORMAT: format, TILEMATRIX: '15', TILEROW: '11374', TILECOL: '16978',
    })
    assert.ok(source.options.attribution.includes(`https://cartes.gouv.fr/rechercher-une-donnee/dataset/${dataset}`))
  }
})

test('applique les bornes, opacités et niveaux de superposition des options IGN', () => {
  const { contours, relief } = ignPlanOverlays
  assert.equal(contours.options.minZoom, 6)
  assert.equal(contours.options.maxNativeZoom, 18)
  assert.equal(relief.options.maxNativeZoom, 18)
  assert.equal(contours.options.opacity, 0.7)
  assert.equal(relief.options.opacity, 0.22)
  assert.ok(contours.options.zIndex > relief.options.zIndex && relief.options.zIndex > 1)
})

test('conserve fond et options IGN d’une carte à l’autre sans modifier l’état précédent', () => {
  const initial = mapPresets.trail
  const sansCourbes = withToggledOverlay(initial, 'contours')
  assert.deepEqual(sansCourbes, { basemap: 'ignPlan', planOptions: { contours: false, relief: true } })
  assert.deepEqual(initial.planOptions, { contours: true, relief: true })
  const aerien = withBasemap(sansCourbes, 'ignAerial')
  assert.deepEqual(aerien, { basemap: 'ignAerial', planOptions: { contours: false, relief: true } })
  assert.deepEqual(withBasemap(aerien, 'ignPlan').planOptions, sansCourbes.planOptions)
})
