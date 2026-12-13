import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { LatLng, LatLngBoundsLiteral, LatLngTuple, LeafletMouseEvent } from 'leaflet'
import { Maximize, Minimize } from 'lucide-react'
import type { TrailMapPreview, TrailMapSettings, TrailSample } from '../../types'
import { useResource } from '../../lib/community'
import { formatNombre } from '../../lib/format'
import { mapPresets } from '../../lib/mapBasemaps'
import type { MapPreset } from '../../lib/mapBasemaps'
import { defaultTrailMapSettings } from '../../lib/mapBlocks'
import { Button } from '../ui/form'
import { Modal } from '../ui/overlay'
import { TrailProfile } from './TrailProfile'
import { InteractiveMap } from './InteractiveMap'
import type { InteractiveMapHandle } from './InteractiveMap'
const slopeStyles = [
  ['down', '#15803D', 'Descente'],
  ['flat', '#EAB308', 'Plat ou pente faible'],
  ['up', '#DC2626', 'Montée'],
  ['unknown', '#475569', 'Pente non calculable'],
] as const
const passageTime = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

function routeGeometry(segments: TrailSample[][]) {
  let previousLongitude = segments[0][0].coordinates[1]
  const lines = segments.map(segment => segment.map(sample => {
    const [latitude, longitude] = sample.coordinates
    // Déplie les longitudes pour que le tracé reste continu à l’antiméridien.
    previousLongitude = longitude + 360 * Math.round((previousLongitude - longitude) / 360)
    const coordinates: LatLngTuple = [latitude, previousLongitude]
    return { sample, coordinates }
  }))
  const points = lines.flat()
  const latitudes = points.map(point => point.coordinates[0])
  const longitudes = points.map(point => point.coordinates[1])
  const bounds: LatLngBoundsLiteral = [
    [Math.min(...latitudes), Math.min(...longitudes)],
    [Math.max(...latitudes), Math.max(...longitudes)],
  ]
  const slopes: Record<(typeof slopeStyles)[number][0], LatLngTuple[][]> = { down: [], flat: [], up: [], unknown: [] }
  for (const line of lines) {
    let previousSlope: keyof typeof slopes | undefined
    for (let index = 1; index < line.length; index++) {
      const current = line[index]
      const start = line[index - 1].coordinates
      if (start[0] === current.coordinates[0] && start[1] === current.coordinates[1]) continue
      const slope = current.sample.slope ?? 'unknown'
      const group = slopes[slope]
      if (slope === previousSlope) group[group.length - 1].push(current.coordinates)
      else group.push([start, current.coordinates])
      previousSlope = slope
    }
  }
  return { points, bounds, slopes, lines: lines.map(line => line.map(point => point.coordinates)) }
}

export function TrailMap({ preview, path, secure = false, settings = defaultTrailMapSettings, showTimes = true, showAltitude = true, showDistance = true,
  title = 'Parcours de randonnée', panel }: {
  preview?: TrailMapPreview | null
  path?: string
  secure?: boolean
  settings?: TrailMapSettings
  showTimes?: boolean
  showAltitude?: boolean
  showDistance?: boolean
  /** Titre et informations du parcours repris dans le panneau du plein écran. */
  title?: string
  panel?: ReactNode
}) {
  const { data, error } = useResource<Partial<TrailMapPreview>>(preview?.samples?.length ? undefined : path, secure)
  const samples = preview?.samples?.length ? preview.samples : data?.samples
  const segments = preview?.segments?.length ? preview.segments : data?.segments
  const route = useMemo(() => (samples?.length ? samples : (segments ?? []).map(segment => segment.map(coordinates => ({
    coordinates, distanceKm: null, elevation: null, time: null, slope: null, elevationBreak: true,
  })))).filter(segment => segment.length), [segments, samples])
  const pending = Boolean(path && !data && !samples?.length && !error)

  if (!route.length) return <p role={pending ? 'status' : undefined}>
    {pending ? 'Chargement du tracé GPX…' : 'Le tracé GPX est indisponible.'}
  </p>

  return <InteractiveTrail segments={route} pending={pending} unavailable={Boolean(error)}
    settings={settings} showTimes={showTimes} showAltitude={showAltitude} showDistance={showDistance} showMapLinks={secure}
    title={title} panel={panel} />
}

function InteractiveTrail({ segments, pending, unavailable, settings, showTimes, showAltitude, showDistance, showMapLinks, title, panel }: {
  segments: TrailSample[][]
  pending: boolean
  unavailable: boolean
  settings: TrailMapSettings
  showTimes: boolean
  showAltitude: boolean
  showDistance: boolean
  showMapLinks: boolean
  title: string
  panel: ReactNode
}) {
  const geometry = useMemo(() => routeGeometry(segments), [segments])
  const [handle, setMap] = useState<InteractiveMapHandle>()
  const map = handle?.map
  const [mode, setMode] = useState<TrailMapSettings['initialMode']>()
  const [profileOpen, setProfileOpen] = useState(false)
  const [selected, setSelected] = useState<TrailSample>()
  // Fond et options IGN, mode du tracé et point sélectionné vivent ici : ils survivent
  // au remplacement de la carte intégrée par celle du plein écran, et inversement.
  const [layers, setLayers] = useState<MapPreset>(mapPresets.trail)
  const [fullscreen, setFullscreen] = useState(false)
  const savedView = useRef<{ center: LatLng; zoom: number }>()
  const fullscreenButton = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const profileId = useId()
  const selectedPoint = geometry.points.find(point => point.sample === selected)
  const canSlope = settings.slopes && geometry.points.some(point => point.sample.slope != null)
  const canProfile = settings.profile && geometry.points.some(point => point.sample.elevation != null)
  const colored = canSlope && (mode ?? settings.initialMode) === 'slopes'
  const unavailableFeatures = [
    settings.slopes && !canSlope ? 'les pentes en couleur' : '',
    settings.profile && !canProfile ? 'le profil altimétrique' : '',
  ].filter(Boolean)
  const [southWest, northEast] = geometry.bounds
  const latitude = (southWest[0] + northEast[0]) / 2
  const longitude = (((southWest[1] + northEast[1]) / 2 + 180) % 360 + 360) % 360 - 180

  useEffect(() => {
    if (!map) return
    // Une carte recréée à l’ouverture ou à la fermeture du plein écran reprend la vue quittée.
    const view = savedView.current
    savedView.current = undefined
    if (view) map.setView(view.center, view.zoom, { animate: false })
    else map.fitBounds(geometry.bounds, { padding: [32, 32], maxZoom: 17, animate: false })
  }, [map, geometry.bounds])

  useEffect(() => {
    if (fullscreen || !restoreFocus.current) return
    restoreFocus.current = false
    fullscreenButton.current?.focus()
  }, [fullscreen])

  /** Une seule instance Leaflet à la fois : la carte quittée est détruite, sa vue mémorisée,
   *  et les données du tracé déjà calculées sont réutilisées sans nouveau traitement GPX. */
  function toggleFullscreen(open: boolean) {
    if (map) savedView.current = { center: map.getCenter(), zoom: map.getZoom() }
    setMap(undefined)
    restoreFocus.current = !open
    setFullscreen(open)
  }

  useEffect(() => {
    if (!handle) return
    const { map, leaflet: { layerGroup, polyline } } = handle
    const layers = layerGroup().addTo(map)
    polyline(geometry.lines, { color: 'white', weight: colored ? 10 : 8, opacity: 0.95, interactive: false }).addTo(layers)
    if (colored) {
      // Le liseré foncé garde la pente jaune lisible sur les tuiles claires.
      polyline(geometry.lines, { color: '#334155', weight: 7, opacity: 0.95, interactive: false }).addTo(layers)
      for (const [key, color] of slopeStyles) {
        if (!geometry.slopes[key].length) continue
        polyline(geometry.slopes[key], { color, weight: 5, opacity: 1, interactive: false }).addTo(layers)
      }
    } else {
      polyline(geometry.lines, { color: '#16473a', weight: 5, opacity: 1, interactive: false }).addTo(layers)
    }
    return () => { layers.remove() }
  }, [handle, geometry, colored])

  useEffect(() => {
    if (!handle) return
    const { map, leaflet: { layerGroup, marker, divIcon } } = handle
    const layers = layerGroup().addTo(map)
    const endpoints = [
      { point: geometry.points[0], label: 'Départ', text: 'D', background: 'bg-forest', anchor: 26 },
      { point: geometry.points[geometry.points.length - 1], label: 'Arrivée', text: 'A', background: 'bg-violet-800', anchor: -2 },
    ]
    // Les lettres sont décalées de part et d’autre du point pour rester lisibles sur une boucle.
    for (const { point, label, text, background, anchor } of endpoints) {
      marker(point.coordinates, {
        title: label, alt: label, autoPanOnFocus: false,
        icon: divIcon({
          className: '',
          html: `<span class="flex h-6 w-6 items-center justify-center rounded-full border-2 border-white ${background} font-bold text-white">${text}</span>`,
          iconSize: [24, 24], iconAnchor: [anchor, 12],
        }),
      }).on('click', () => setSelected(point.sample)).addTo(layers)
    }

    let dragging = false
    const dragStart = () => { dragging = true }
    const dragEnd = () => { dragging = false }
    function pick(event: LeafletMouseEvent) {
      if (dragging) return
      let target: TrailSample | undefined
      let nearest = 24 ** 2
      for (const point of geometry.points) {
        const projected = map.latLngToContainerPoint(point.coordinates)
        const distance = (projected.x - event.containerPoint.x) ** 2 + (projected.y - event.containerPoint.y) ** 2
        if (distance < nearest) { nearest = distance; target = point.sample }
      }
      if (target) setSelected(target)
    }
    map.on('dragstart', dragStart).on('dragend', dragEnd).on('mousemove', pick).on('click', pick)
    return () => {
      map.off('dragstart', dragStart).off('dragend', dragEnd).off('mousemove', pick).off('click', pick)
      layers.remove()
    }
  }, [handle, geometry])

  useEffect(() => {
    if (!handle || !selectedPoint) return
    const dot = handle.leaflet.circleMarker(selectedPoint.coordinates, {
      radius: 7, color: 'white', weight: 3, fillColor: '#18262d', fillOpacity: 1,
      interactive: false, className: 'trail-selected-point',
    }).addTo(handle.map)
    return () => { dot.remove() }
  }, [handle, selectedPoint])

  const mapView = (className: string) => <InteractiveMap label="Carte du tracé de randonnée" className={className}
    preset={mapPresets.trail} layers={layers} onLayersChange={setLayers} onReady={setMap}
    toolbar={fullscreen
      ? <Button size="petit" variant="secondaire" onClick={() => toggleFullscreen(false)}>
        <Minimize size={16} aria-hidden="true" /> Quitter le plein écran
      </Button>
      : <Button ref={fullscreenButton} size="petit" variant="secondaire" aria-haspopup="dialog" onClick={() => toggleFullscreen(true)}>
        <Maximize size={16} aria-hidden="true" /> Plein écran
      </Button>}
    onKeyDown={event => {
      if (!event.shiftKey || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
      event.preventDefault()
      event.stopPropagation()
      const direction = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1
      const index = selectedPoint ? geometry.points.indexOf(selectedPoint) : direction > 0 ? -1 : geometry.points.length
      setSelected(geometry.points[Math.max(0, Math.min(geometry.points.length - 1, index + direction))].sample)
    }} />
  const controls = <div className="mt-2 flex flex-wrap gap-2">
    <Button size="petit" variant="secondaire" aria-label="Zoom avant sur le parcours" disabled={!map} onClick={() => map?.zoomIn()}>+</Button>
    <Button size="petit" variant="secondaire" aria-label="Zoom arrière sur le parcours" disabled={!map} onClick={() => map?.zoomOut()}>−</Button>
    <Button size="petit" variant="secondaire" disabled={!map} onClick={() => map?.fitBounds(geometry.bounds, { padding: [32, 32], maxZoom: 17 })}>Recentrer</Button>
    {canSlope && <div role="group" aria-label="Mode d’affichage du tracé" className="flex flex-wrap gap-2">
      <Button size="petit" variant={colored ? 'secondaire' : 'primaire'} aria-pressed={!colored}
        onClick={() => setMode('classic')}>Tracé classique</Button>
      <Button size="petit" variant={colored ? 'primaire' : 'secondaire'} aria-pressed={colored}
        onClick={() => setMode('slopes')}>Pentes en couleur</Button>
    </div>}
  </div>
  const notes = <div className="mt-2 grid gap-2 text-sm">
    <p>D indique le départ, A l’arrivée. Glissez pour déplacer la carte. Au clavier, Maj + flèches sélectionne un point.</p>
    {colored && <ul aria-label="Légende des pentes" className="flex flex-wrap gap-x-4 gap-y-1">
      {slopeStyles.filter(([key]) => key !== 'unknown' || geometry.slopes.unknown.length).map(([key, color, label]) =>
        <li key={key} className="flex items-center gap-2"><span aria-hidden="true" className="h-2 w-5 rounded border border-slate-700" style={{ backgroundColor: color }} />{label}</li>)}
    </ul>}
    {pending && <p role="status">Chargement des mesures du tracé…</p>}
    {unavailable && <p>Mesures détaillées indisponibles. Le tracé classique reste accessible.</p>}
    {!pending && !unavailable && unavailableFeatures.length > 0 && (
      <p>Données GPX insuffisantes pour {unavailableFeatures.join(' et ')}.</p>
    )}
    {selectedPoint && (showDistance || showAltitude || (showTimes && selected?.time)) && <p className="flex min-h-10 flex-wrap items-center gap-x-4 rounded border border-line bg-white px-2">
      {showDistance && selected?.distanceKm != null && <span>{formatNombre(selected.distanceKm)} km du départ</span>}
      {showAltitude && <span>{selected?.elevation != null ? `${formatNombre(selected.elevation)} m d’altitude` : 'Altitude non renseignée'}</span>}
      {showTimes && selected?.time && <span>Passage à {passageTime.format(new Date(selected.time))}</span>}
    </p>}
    {showMapLinks && <>
      <a className="w-fit font-bold text-forest underline underline-offset-4"
        href={`https://www.openstreetmap.org/#map=14/${latitude}/${longitude}`}>Voir les environs sur OpenStreetMap</a>
      <a className="w-fit underline underline-offset-4" href="https://www.openstreetmap.org/fixthemap">Signaler un problème sur la carte</a>
    </>}
  </div>
  const profile = canProfile && <TrailProfile segments={segments} selected={selectedPoint?.sample} select={setSelected} />

  if (fullscreen) return <>
    {/* La carte intégrée est remplacée par un emplacement de même hauteur : la page ne bouge pas. */}
    <figure className="grid h-72 min-w-0 place-items-center rounded-xl border border-line bg-leaf-pale p-3 text-center sm:h-96">
      <p>Carte affichée en plein écran.</p>
    </figure>
    <Modal open onClose={() => toggleFullscreen(false)} title={title} size="fullscreen">
      {/* Portrait étroit : carte puis informations, dans un seul défilement vertical.
          À partir de 640 px (tablette, smartphone en paysage) : carte et panneau défilant côte à côte. */}
      <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto overscroll-contain sm:grid-cols-[minmax(0,65fr)_minmax(16rem,35fr)] sm:grid-rows-[minmax(0,1fr)] sm:overflow-hidden">
        {/* La carte garde au moins 16 rem de haut : sur un écran bas, les commandes défilent sous la carte. */}
        <div className="flex min-w-0 flex-col sm:min-h-0 sm:overflow-y-auto sm:overscroll-contain">
          {mapView('h-[60dvh] min-h-64 shrink-0 sm:h-auto sm:flex-1')}
          {controls}
        </div>
        <div aria-label="Informations du parcours" role="region" className="@container grid min-w-0 content-start gap-4 sm:overflow-y-auto sm:overscroll-contain sm:pr-1">
          {panel}
          {notes}
          {profile && <section aria-label="Profil altimétrique">{profile}</section>}
        </div>
      </div>
    </Modal>
  </>

  return (
    <figure className="min-w-0 rounded-xl border border-line bg-leaf-pale p-3">
      {mapView('h-72 sm:h-96')}
      {controls}
      {notes}
      {canProfile && <Button className="mt-3" size="petit" variant="secondaire" aria-expanded={profileOpen}
        aria-controls={profileId} onClick={() => setProfileOpen(open => !open)}>
        {profileOpen ? 'Masquer le profil altimétrique' : 'Afficher le profil altimétrique'}
      </Button>}
      <div id={profileId} hidden={!canProfile || !profileOpen}>
        {profileOpen && profile}
      </div>
    </figure>
  )
}
