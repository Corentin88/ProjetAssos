import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowDownToLine, ArrowUpToLine, CalendarClock, Clock3, Download, Gauge, Mountain, Route, TrendingDown, TrendingUp } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ElevationSource, Trail, TrailBlockFields, TrailMapSettings, TrailVisibility } from '../../types'
import { authErrorMessage, protectedRequest, useCurrentUser } from '../../lib/auth'
import { retourDepuis } from '../../lib/auth-return'
import { formatDateTime, formatNombre } from '../../lib/format'
import { defaultTrailMapSettings, defaultTrailVisibility } from '../../lib/mapBlocks'
import { formatTrailDuration } from '../../lib/trailDuration'
import { Alert } from '../ui/feedback'
import { Button, buttonClasses } from '../ui/form'
import { TrailMap } from './TrailMap'

export const difficulties = { EASY: 'Facile', MEDIUM: 'Intermédiaire', HARD: 'Difficile' } as const

type TrailMeasure = { label: string; value: ReactNode; icon: LucideIcon }

function TrailMeasures({ measures }: { measures: TrailMeasure[] }) {
  const visible = measures.filter(measure => measure.value != null)
  if (!visible.length) return null
  return (
    <dl aria-label="Mesures de la randonnée" className="grid min-w-0 gap-2 @sm:grid-cols-2">
      {visible.map(({ label, value, icon: Icon }) => (
        <div key={label} className="min-w-0 rounded-lg border border-line bg-leaf-pale px-3 py-2 [overflow-wrap:anywhere]">
          <dt className="flex items-start gap-2 text-sm font-semibold text-bark">
            <Icon aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-forest" />
            {label}
          </dt>
          <dd className="m-0 mt-0.5 pl-6 text-base leading-snug font-bold text-forest">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  )
}

export function TrailDetails({ trail, mapPreview, visibility = defaultTrailVisibility,
  mapSettings = defaultTrailMapSettings, mediaId, gpxAvailable, elevationSource, contentPath, blockId }: {
  trail: Trail | TrailBlockFields
  mapPreview?: Trail['mapPreview'] | null
  visibility?: TrailVisibility
  mapSettings?: TrailMapSettings
  mediaId?: string
  gpxAvailable?: boolean
  elevationSource?: ElevationSource
  /** Contenu publié propriétaire du parcours (`/articles/<id>` ou `/association`) ; absent dans l'éditeur. */
  contentPath?: string
  blockId?: string
}) {
  const user = useCurrentUser()
  const location = useLocation()
  const headingId = useId()
  const [error, setError] = useState('')
  const [downloading, setDownloading] = useState(false)
  const download = async () => {
    setDownloading(true)
    setError('')
    try {
      const path = `${contentPath}${blockId ? `/blocks/${blockId}` : ''}/gpx`
      const file = await protectedRequest<Blob>(path, 'GET', undefined, true)
      const url = URL.createObjectURL(file)
      const link = document.createElement('a')
      link.href = url
      // Nom du média fourni par le serveur ; « parcours.gpx » seulement si l'en-tête est absent.
      link.download = file instanceof File && file.name ? file.name : 'parcours.gpx'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (error) { setError(authErrorMessage(error)) }
    finally { setDownloading(false) }
  }

  const route = 'durationSeconds' in trail
    ? trail : { ...trail, durationSeconds: trail.duration * 60, departureAt: null, arrivalAt: null, elevationMin: null, elevationMax: null }
  const preview = mapPreview ?? ('mapPreview' in trail ? trail.mapPreview : null)
  const gpxId = mediaId ?? ('gpxMediaId' in trail ? trail.gpxMediaId : undefined)
  const hasTrace = Boolean(preview?.segments.some(segment => segment.length >= 2))
  const canDownload = gpxAvailable ?? (hasTrace && Boolean(contentPath || gpxId))
  const mapPath = contentPath
    ? `${contentPath}${blockId ? `/blocks/${blockId}` : ''}/gpx/map`
    : gpxId ? `/admin/content/gpx/${gpxId}/preview` : undefined
  const mesure = (enabled: boolean, value: number | null, unit: string, sign = '') =>
    enabled && value != null ? `${value === 0 ? '' : sign}${formatNombre(value)} ${unit}` : null
  const date = (enabled: boolean, value: string | null) =>
    enabled && value ? <time dateTime={value}>{formatDateTime(value)}</time> : null
  const arrondiAltitude = (value: number | null) => value == null ? null : Math.round(value)
  const relief = [
    { label: 'Dénivelé positif (D+)', value: mesure(visibility.elevationGain, route.elevationGain, 'm', '+'), icon: TrendingUp },
    { label: 'Dénivelé négatif (D−)', value: mesure(visibility.elevationLoss, route.elevationLoss, 'm', '−'), icon: TrendingDown },
    { label: 'Altitude minimale', value: mesure(visibility.elevationMin, arrondiAltitude(route.elevationMin), 'm'), icon: ArrowDownToLine },
    { label: 'Altitude maximale', value: mesure(visibility.elevationMax, arrondiAltitude(route.elevationMax), 'm'), icon: ArrowUpToLine },
  ]
  const measures = [
    { label: 'Distance', value: mesure(visibility.distance, route.distance, 'km'), icon: Route },
    { label: 'Durée de la randonnée', value: visibility.duration && route.durationSeconds != null ? formatTrailDuration(route.durationSeconds) : null, icon: Clock3 },
    ...relief,
    { label: 'Départ', value: date(visibility.departure, route.departureAt), icon: CalendarClock },
    { label: 'Arrivée', value: date(visibility.arrival, route.arrivalAt), icon: CalendarClock },
    { label: 'Difficulté', value: visibility.difficulty && route.difficulty ? difficulties[route.difficulty] : null, icon: Gauge },
  ]
  const showMap = visibility.map && Boolean(hasTrace || gpxAvailable || gpxId)
  const showMapAltitudes = visibility.elevationMin || visibility.elevationMax || mapSettings.profile
  const showElevationSource = relief.some(measure => measure.value != null) || (showMap && (showMapAltitudes || mapSettings.slopes))
  const title = route.name || 'Parcours de randonnée'
  // Mêmes éléments dans le bloc et dans le panneau du plein écran : aucune valeur recalculée.
  const details = <>
    <TrailMeasures measures={measures} />
    {visibility.description && route.description && <p className="min-w-0 whitespace-pre-line [overflow-wrap:anywhere]">{route.description}</p>}
    {showElevationSource && (elevationSource === 'ign' || elevationSource === 'mixed') &&
      <p className="text-sm text-mist">{elevationSource === 'mixed' ? 'Altitudes GPX complétées par l’IGN RGE ALTI.' : 'Altitudes estimées à partir du modèle IGN RGE ALTI.'}</p>}
  </>
  const downloadSection = <>
    {visibility.download && canDownload && blockId && !contentPath && (
      <Button className="mt-4" disabled><Download aria-hidden="true" className="h-5 w-5" /> Télécharger le parcours GPX</Button>
    )}
    {visibility.download && canDownload && contentPath && <div className="mt-4">
      {user?.statut === 'actif' ? (
        <Button onClick={() => void download()} disabled={downloading}>
          <Download aria-hidden="true" className="h-5 w-5" /> Télécharger le parcours GPX
        </Button>
      ) : !user ? (
        // Le retour après connexion vise le bloc Randonnée, y compris depuis le plein écran.
        <Link to="/connexion" state={retourDepuis(location, blockId ? `bloc-${blockId}` : 'parcours-gpx')}
          className={buttonClasses('secondaire')}>Se connecter pour télécharger le GPX</Link>
      ) : <p>Le téléchargement GPX est réservé aux comptes actifs.</p>}
      {error && <Alert kind="erreur" title="Téléchargement impossible">{error}</Alert>}
    </div>}
  </>

  return (
    <section id={contentPath && !blockId ? 'parcours-gpx' : undefined} tabIndex={contentPath && !blockId ? -1 : undefined}
      aria-labelledby={headingId} className="carte scroll-mt-24 @container mt-6 grid min-w-0 gap-4 p-4 sm:p-6">
      <h2 id={headingId} className="flex min-w-0 items-start gap-2 text-xl text-forest [overflow-wrap:anywhere]">
        <Mountain aria-hidden="true" className="h-6 w-6 shrink-0" />
        {title}
      </h2>
      {details}
      {showMap && <TrailMap preview={preview} path={mapPath} secure={!contentPath}
        settings={mapSettings} showDistance={visibility.distance} showTimes={visibility.departure || visibility.arrival}
        showAltitude={showMapAltitudes} title={title} panel={<>{details}{downloadSection}</>} />}
      {visibility.map && !contentPath && !hasTrace && !gpxId && <p>Associez un fichier GPX dans l’éditeur pour afficher le tracé.</p>}
      {downloadSection}
    </section>
  )
}
