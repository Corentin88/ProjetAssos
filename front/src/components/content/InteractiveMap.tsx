import { useEffect, useRef, useState } from 'react'
import type { KeyboardEventHandler, ReactNode } from 'react'
import type { Map as LeafletMap } from 'leaflet'
import { ignPlanOverlayIds, ignPlanOverlays, mapBasemaps, mapZoom, withBasemap, withToggledOverlay } from '../../lib/mapBasemaps'
import type { MapPreset, MapTileSource } from '../../lib/mapBasemaps'
import { MapBasemapMenu } from './MapBasemapMenu'

export type InteractiveMapHandle = { map: LeafletMap; leaflet: typeof import('leaflet') }

export function InteractiveMap({ label, className, preset, layers: controlledLayers, onLayersChange, toolbar, onReady, onKeyDown }: {
  label: string
  className: string
  preset: MapPreset
  /** Couches pilotées par le parent, pour les conserver quand la carte est recréée (plein écran). */
  layers?: MapPreset
  onLayersChange?: (layers: MapPreset) => void
  /** Actions placées à gauche de la barre supérieure, à l’opposé de « Fond de carte ». */
  toolbar?: ReactNode
  onReady: (handle: InteractiveMapHandle) => void
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>
}) {
  const container = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [handle, setHandle] = useState<InteractiveMapHandle>()
  const [ownLayers, setOwnLayers] = useState(preset)
  const layers = controlledLayers ?? ownLayers
  const { basemap, planOptions } = layers
  const setLayers = onLayersChange ?? setOwnLayers
  const [mapError, setMapError] = useState(false)

  useEffect(() => {
    const node = container.current
    if (!node) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setVisible(true)
        observer.disconnect()
      }
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const node = container.current
    if (!visible || !node) return
    let cancelled = false
    let dispose: (() => void) | undefined
    // Les pages sans carte ne chargent ni le moteur ni sa feuille de styles.
    void Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]).then(([leaflet]) => {
      if (cancelled) return
      const map = leaflet.map(node, {
        ...mapZoom, zoomControl: false,
        scrollWheelZoom: true, doubleClickZoom: true, touchZoom: true,
      })
      const resize = new ResizeObserver(() => map.invalidateSize({ pan: false }))
      dispose = () => { resize.disconnect(); map.remove() }
      map.attributionControl.setPrefix(false)
      resize.observe(node)
      const ready = { map, leaflet }
      setHandle(ready)
      onReady(ready)
    }).catch(() => { if (!cancelled) setMapError(true) })
    return () => { cancelled = true; dispose?.() }
  }, [visible, onReady])

  const source = mapBasemaps[basemap]

  return (
    <>
      {(toolbar || handle) && <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
        {toolbar}
        {handle && <MapBasemapMenu active={basemap} select={id => setLayers(withBasemap(layers, id))} planOptions={planOptions}
          toggleOverlay={id => setLayers(withToggledOverlay(layers, id))} />}
      </div>}
      <div ref={container} role="region" aria-label={label} onKeyDownCapture={onKeyDown}
        className={`relative isolate z-0 w-full rounded-lg border border-line ${className}`}
        style={{ backgroundColor: 'var(--color-leaf-pale)' }} />
      {mapError && <p role="status" className="mt-2 text-sm">Impossible de charger la carte. Réessayez en rechargeant la page.</p>}
      {handle && <>
        <MapTiles key={basemap} handle={handle} source={source}
          errorMessage={`Le fond ${source.label} ne se charge pas correctement. Les repères restent visibles. ${
            basemap === 'osm' ? 'Vous pouvez choisir un autre fond.' : 'Essayez OpenStreetMap dans « Fond de carte ».'}`} />
        {basemap === 'ignPlan' && ignPlanOverlayIds.filter(id => planOptions[id]).map(id => (
          <MapTiles key={id} handle={handle} source={ignPlanOverlays[id]}
            errorMessage={`${ignPlanOverlays[id].label} : chargement incomplet. Le Plan IGN et les repères restent utilisables.`} />
        ))}
      </>}
    </>
  )
}

function MapTiles({ handle, source: { url, options }, errorMessage }: {
  handle: InteractiveMapHandle
  source: MapTileSource
  errorMessage: string
}) {
  const [tileError, setTileError] = useState(false)

  useEffect(() => {
    const { map, leaflet } = handle
    // Chaque couche a son propre cycle de vie, pour éviter de recharger le fond ou l’autre option.
    const tiles = leaflet.tileLayer(url, {
      ...mapZoom,
      ...options,
      referrerPolicy: 'strict-origin-when-cross-origin',
    })
    let failed = 0
    let loaded = 0
    setTileError(false)
    tiles.on('loading', () => { failed = 0; loaded = 0 })
    tiles.on('tileerror', () => { failed++ })
    tiles.on('tileload', () => { loaded++ })
    tiles.on('load', () => { setTileError(failed >= 2 && failed >= loaded) })
    tiles.addTo(map)
    return () => {
      // Leaflet détache ses écouteurs de la carte lors de l’événement « remove ».
      tiles.remove()
      tiles.off()
    }
  }, [handle, url, options])

  return tileError && <p role="status" className="mt-2 text-sm">{errorMessage}</p>
}
