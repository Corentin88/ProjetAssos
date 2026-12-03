import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Block, GpxFileMetadata, GpxPreview, TrailBlockFields, TrailMeasurements, TrailVisibility } from '../../types'
import { ApiError, authErrorMessage, protectedRequest } from '../../lib/auth'
import { useResource } from '../../lib/community'
import { toInputDateTime } from '../../lib/format'
import { defaultTrailMapSettings, defaultTrailVisibility, emptyTrail } from '../../lib/mapBlocks'
import { parseTrailDuration, splitTrailDuration } from '../../lib/trailDuration'
import type { TrailDurationInput } from '../../lib/trailDuration'
import { difficulties } from '../content/TrailDetails'
import { TrailMap } from '../content/TrailMap'
import { Button, Field, Input, Select, Textarea } from '../ui/form'
import { MediaPicker } from './MediaPicker'

const elevationFields = [
  ['elevationGain', 'Dénivelé positif (m)', 0, 'any'],
  ['elevationLoss', 'Dénivelé négatif (m)', 0, 'any'],
] as const
const altitudeFields = [
  ['elevationMin', 'Altitude minimale (m)', undefined, 'any'],
  ['elevationMax', 'Altitude maximale (m)', undefined, 'any'],
] as const
const distanceField = ['distance', 'Distance (km)', 0, 'any'] as const
const durationFields = [['hours', 'Heures', undefined], ['minutes', 'Minutes', 59]] as const
const dateFields = [['departureAt', 'Départ'], ['arrivalAt', 'Arrivée']] as const
const visibilityGroups = [
  ['Informations générales', [['distance', 'Distance'], ['duration', 'Durée de la randonnée'],
    ['difficulty', 'Difficulté'], ['description', 'Description']]],
  ['Dates et heures', [['departure', 'Départ'], ['arrival', 'Arrivée']]],
  ['Dénivelés', [['elevationGain', 'Dénivelé positif'], ['elevationLoss', 'Dénivelé négatif']]],
  ['Altitudes', [['elevationMin', 'Altitude minimale'], ['elevationMax', 'Altitude maximale']]],
] as const satisfies readonly (readonly [string, readonly (readonly [keyof TrailVisibility, string])[]])[]
const altitudeKeys = [...elevationFields, ...altitudeFields].map(([key]) => key)
const measurementKeys = [...altitudeKeys, 'distance', 'durationSeconds', ...dateFields.map(([key]) => key)] as const
const visibilityGroupClass = 'min-w-0 rounded-xl border border-line px-3 pb-2'
const pairedFieldClass = 'min-w-0 @lg/trail:row-span-3 @lg/trail:grid @lg/trail:grid-rows-subgrid'

function TrailFieldGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset className="col-span-full min-w-0 border-t border-line pt-2">
      <legend className="pr-2 font-bold text-forest">{label}</legend>
      <div className="grid gap-3 @lg/trail:grid-cols-2">{children}</div>
    </fieldset>
  )
}

function prefillTrail(trail: TrailBlockFields, next: TrailMeasurements, previous: TrailMeasurements | undefined,
  enrichAltitude: boolean): TrailBlockFields {
  const keys = enrichAltitude ? altitudeKeys : measurementKeys
  const measurements = Object.fromEntries(keys.map(key => [
    key, trail[key] == null || trail[key] === previous?.[key] ? next[key] ?? null : trail[key],
  ]))
  return {
    ...trail,
    ...measurements,
    name: !enrichAltitude && (!trail.name.trim() || trail.name === previous?.name) ? next.name || trail.name : trail.name,
  }
}

/**
 * Avertissement éditorial : le GPX téléchargé par les membres peut contenir des informations
 * que la carte n'affiche pas. Le fichier n'est jamais modifié automatiquement.
 */
function GpxMetadataNotice({ metadata, visibility }: { metadata?: GpxFileMetadata; visibility: TrailVisibility }) {
  if (!metadata || !visibility.download) return null
  const found = [
    metadata.times && 'des dates et heures de passage',
    metadata.author && 'un nom ou une adresse d’auteur',
    metadata.creator && `le logiciel de création (« ${metadata.creator} »)`,
    metadata.waypoints > 0 && `${metadata.waypoints} point${metadata.waypoints > 1 ? 's' : ''} d’intérêt nommé${metadata.waypoints > 1 ? 's' : ''}`,
    metadata.notes && 'des descriptions, commentaires ou liens',
    metadata.extensions && 'des données d’appareil (extensions, par exemple fréquence cardiaque)',
  ].filter((item): item is string => Boolean(item))
  if (!found.length) return null
  return (
    <div role="note" className="rounded-lg border border-line bg-sand p-3 text-sm">
      <p className="font-bold">Vérifiez le fichier avant publication</p>
      <p className="mt-1">Le GPX téléchargeable par les membres peut contenir : {found.join(', ')}.</p>
      {metadata.times && (!visibility.departure || !visibility.arrival) && (
        <p className="mt-1">Les horaires masqués dans l’article restent présents dans le fichier téléchargé.</p>
      )}
      <p className="mt-1">Si ces informations ne doivent pas être partagées, importez un fichier nettoyé ou décochez « Autoriser le téléchargement GPX ».</p>
    </div>
  )
}

function getGpxPreview(id: string) {
  return protectedRequest<GpxPreview>(`/admin/content/gpx/${id}/preview`)
}

export function TrailEditor({ block, onChange, onBusy, onDurationError, errors }: {
  block: Block
  onChange: (patch: Partial<Block>) => void
  onBusy?: (id: string, busy: boolean) => void
  onDurationError?: (id: string, fieldId?: string) => void
  errors?: Record<string, string>
}) {
  const trail = block.trail ?? emptyTrail
  const visibility = block.visibility ?? defaultTrailVisibility
  const settings = block.mapSettings ?? defaultTrailMapSettings
  const fieldId = (field: string) => `blk-${block.id}-${field}`
  const [failedFile, setFailedFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [imported, setImported] = useState<{ id: string; name: string }>()
  const [pickerOpen, setPickerOpen] = useState(false)
  const [analysis, setAnalysis] = useState<{ id: string; preview: GpxPreview }>()
  const [durationInput, setDurationInput] = useState<TrailDurationInput>()
  const fileInput = useRef<HTMLInputElement>(null)
  const pendingUpload = useRef<{ file: File; id: string }>()
  const lastExtraction = useRef<{ id: string; details: TrailMeasurements }>()

  const durationValues = durationInput ?? splitTrailDuration(trail.durationSeconds)
  const durationErrors = durationInput && parseTrailDuration(durationInput).errors

  function changeDuration(field: keyof TrailDurationInput, input: HTMLInputElement) {
    const values = { ...durationValues, [field]: input.validity.badInput ? null : input.value }
    const result = parseTrailDuration(values)
    setDurationInput(values)
    const firstError = durationFields.find(([key]) => result.errors?.[key])
    onDurationError?.(block.id, firstError && fieldId(`duration-${firstError[0]}`))
    if (result.seconds !== undefined)
      onChange({ trail: { ...trail, durationSeconds: result.seconds } })
  }

  async function chooseGpx(load: () => Promise<{ id: string; preview: GpxPreview }>,
    { localFile, selectedName, enrichAltitude = false }: { localFile?: File; selectedName?: string; enrichAltitude?: boolean } = {}) {
    setError('')
    setFailedFile(null)
    setBusy(true)
    onBusy?.(block.id, true)
    try {
      const previous = lastExtraction.current
      const priorDetails = block.mediaId && previous?.id !== block.mediaId
        ? await getGpxPreview(block.mediaId).then(value => value.details).catch(() => undefined)
        : previous?.details
      const { id, preview } = await load()
      if (!preview?.details || !preview.segments?.some(segment => segment.length >= 2))
        throw new ApiError(502, 'Le serveur n’a pas renvoyé de tracé GPX exploitable. Réessayez.')
      const nextTrail = prefillTrail(trail, preview.details, priorDetails, enrichAltitude)
      // L'enrichissement ne touche qu'aux altitudes. Seule une nouvelle extraction peut remplacer la durée.
      if (nextTrail.durationSeconds !== trail.durationSeconds) {
        setDurationInput(undefined)
        onDurationError?.(block.id)
      }
      onChange({
        mediaId: id,
        mapPreview: { segments: preview.segments, samples: preview.samples },
        trail: nextTrail,
      })
      lastExtraction.current = { id, details: preview.details }
      setAnalysis({ id, preview })
      const name = localFile?.name ?? selectedName
      if (name) setImported({ id, name })
      if (localFile) pendingUpload.current = undefined
      else if (fileInput.current) fileInput.current.value = ''
    } catch (error) {
      setFailedFile(localFile ?? null)
      setError(`${localFile ? 'Import GPX impossible.' : 'Association du GPX impossible.'} ${authErrorMessage(error)}`)
    } finally {
      setBusy(false)
      onBusy?.(block.id, false)
    }
  }

  function upload(file: File) {
    if (!file.size || file.size > 5 * 1024 * 1024) {
      setFailedFile(null)
      setError('Sélectionnez un fichier GPX non vide de 5 Mio maximum.')
      return
    }
    void chooseGpx(async () => {
      if (pendingUpload.current?.file === file) {
        const { id } = pendingUpload.current
        return { id, preview: await getGpxPreview(id) }
      }
      const body = new FormData()
      body.set('file', file)
      const { id, preview } = await protectedRequest<{ id: string; preview?: GpxPreview }>('/admin/content/gpx', 'POST', body)
      pendingUpload.current = { file, id }
      return { id, preview: preview?.details ? preview : await getGpxPreview(id) }
    }, { localFile: file })
  }

  const gpxError = error || errors?.[fieldId('file')]
  const nameError = errors?.[fieldId('name')]
  const localName = imported?.id === block.mediaId ? imported?.name : undefined
  const { data: associatedFile } = useResource<{ nom: string }>(
    block.mediaId && !localName ? `/admin/content/media/${block.mediaId}` : undefined, true,
  )
  const associatedName = localName ?? associatedFile?.nom
  const localAnalysis = analysis?.id === block.mediaId ? analysis?.preview : undefined
  const { data: savedAnalysis, error: analysisError } = useResource<GpxPreview>(
    block.mediaId && !localAnalysis ? `/admin/content/gpx/${block.mediaId}/preview` : undefined, true,
  )
  const altitude = localAnalysis ?? savedAnalysis

  function numberField([key, label, min, step]: typeof distanceField | typeof altitudeFields[number] | typeof elevationFields[number]) {
    const id = fieldId(key)
    const error = errors?.[id]
    return (
      <Field key={key} label={label} htmlFor={id} error={error} className={key === 'distance' ? 'min-w-0' : pairedFieldClass}>
        <Input id={id} type="number" min={min} step={step} value={trail[key] ?? ''}
          invalid={Boolean(error)} describedBy={error ? `${id}-err` : undefined} onChange={event => {
            const value = event.target.valueAsNumber
            onChange({ trail: { ...trail, [key]: Number.isFinite(value) ? value : null } })
          }} />
      </Field>
    )
  }

  function visibilityOption(key: keyof TrailVisibility, label: string) {
    return (
      <label key={key} className="flex min-h-11 items-center gap-2">
        <input type="checkbox" checked={visibility[key]} className="h-5 w-5 shrink-0 accent-forest"
          onChange={event => onChange({ visibility: { ...visibility, [key]: event.target.checked } })} />
        {label}
      </label>
    )
  }

  return (
    <div className="@container/trail min-w-0">
      <fieldset className="grid min-w-0 gap-4 @lg/trail:grid-cols-2" disabled={busy} aria-busy={busy}>
        <legend className="sr-only">Données du parcours</legend>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondaire" onClick={() => setPickerOpen(true)}>Choisir un GPX</Button>
          {block.mediaId && <Button variant="blanc" onClick={() => {
              setError('')
              setFailedFile(null)
              lastExtraction.current = undefined
              if (fileInput.current) fileInput.current.value = ''
              onChange({ mediaId: undefined, mapPreview: null })
          }}>Retirer le GPX</Button>}
        </div>
        <MediaPicker open={pickerOpen} onClose={() => setPickerOpen(false)} titre="Choisir un parcours GPX"
          type="GPX" selectionActive={block.mediaId} onChoose={item => {
            void chooseGpx(async () => ({ id: item.id, preview: await getGpxPreview(item.id) }), { selectedName: item.nom })
          }} />
        <Field label="Fichier GPX à importer" htmlFor={fieldId('file')} error={gpxError} className="min-w-0"
          hint="La sélection lance l’import et préremplit les mesures disponibles. 5 Mio maximum."
        >
          <Input ref={fileInput} id={fieldId('file')} type="file" accept=".gpx,application/gpx+xml"
            invalid={Boolean(gpxError)} describedBy={`${fieldId('file')}-hint${gpxError ? ` ${fieldId('file')}-err` : ''}`}
            onChange={event => {
              const file = event.target.files?.[0]
              if (file) upload(file)
            }} />
          {failedFile && <Button variant="secondaire" size="petit" onClick={() => upload(failedFile)}>Réessayer l’import GPX</Button>}
          {block.mediaId && <p role="status">{associatedName ? `Fichier associé : ${associatedName}` : 'Fichier GPX associé.'}</p>}
        </Field>
        {busy && <p className="col-span-full" role="status">Analyse du GPX et vérification des altitudes IGN…</p>}
        {block.mediaId && !busy && <div className="col-span-full space-y-2">
          <p role="status">
            {analysisError ? 'Analyse du GPX indisponible.' : !altitude ? 'Chargement de l’analyse du GPX…'
              : altitude.enrichment === 'failed' ? 'Enrichissement IGN indisponible. Le GPX reste associé.'
              : altitude.enrichment === 'partial' ? 'Couverture IGN partielle. Certaines altitudes restent manquantes.'
              : altitude.enrichment === 'pending' ? 'Altitudes incomplètes. Enrichissement IGN disponible.'
              : 'Analyse altimétrique terminée.'}
          </p>
          {altitude && <>
            <p className="text-sm text-mist">{altitude.elevationSource === 'mixed' ? 'Altitudes du GPX complétées par l’IGN RGE ALTI.'
              : altitude.elevationSource === 'ign' ? 'Altitudes calculées à partir du modèle de terrain IGN RGE ALTI.'
              : altitude.elevationSource === 'gpx' ? 'Altitudes extraites du GPX.' : 'Aucune altitude disponible.'}
              {altitude.details.departureAt === null && ' Aucun horaire dans le fichier.'}</p>
            {altitude.enrichment !== 'complete' && <Button variant="secondaire" size="petit" onClick={() => {
              const id = block.mediaId
              if (id) void chooseGpx(async () => ({
                id, preview: await protectedRequest<GpxPreview>(`/admin/content/gpx/${id}/elevation`, 'POST'),
              }), { enrichAltitude: true })
            }}>{altitude.enrichment === 'pending' ? 'Enrichir les altitudes avec l’IGN' : 'Réessayer l’enrichissement altimétrique'}</Button>}
          </>}
        </div>}
        <TrailFieldGroup label="Informations du parcours">
          <Field label="Nom du parcours" htmlFor={fieldId('name')} required error={nameError} className={pairedFieldClass}>
            <Input id={fieldId('name')} value={trail.name} maxLength={255} invalid={Boolean(nameError)}
              describedBy={nameError ? `${fieldId('name')}-err` : undefined}
              onChange={event => onChange({ trail: { ...trail, name: event.target.value } })} />
          </Field>
          <Field label="Difficulté" htmlFor={fieldId('difficulty')} className={pairedFieldClass}>
            <Select id={fieldId('difficulty')} value={trail.difficulty ?? ''}
              onChange={event => onChange({ trail: { ...trail, difficulty: (event.target.value || null) as TrailBlockFields['difficulty'] } })}>
              <option value="">Non renseignée</option>
              {Object.entries(difficulties).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </Select>
          </Field>
        </TrailFieldGroup>
        <TrailFieldGroup label="Distance et durée">
          {numberField(distanceField)}
          <fieldset className="min-w-0">
            <legend className="mb-2 text-[1.0625rem] font-bold">
              Durée de la randonnée <span className="font-normal text-mist">(facultatif)</span>
            </legend>
            <div className="grid gap-2 @lg/trail:grid-cols-2">
              {durationFields.map(([field, label, max]) => {
                const id = fieldId(`duration-${field}`)
                const error = durationErrors?.[field] ?? errors?.[id]
                return (
                  <Field key={field} label={label} htmlFor={id} error={error} showOptional={false} className="min-w-0">
                    <Input id={id} type="number" min={0} max={max} step={1} value={durationValues[field] ?? ''}
                      invalid={Boolean(error)} describedBy={error ? `${id}-err` : undefined}
                      onChange={event => changeDuration(field, event.currentTarget)} />
                  </Field>
                )
              })}
            </div>
          </fieldset>
        </TrailFieldGroup>
        <TrailFieldGroup label="Dénivelés">{elevationFields.map(numberField)}</TrailFieldGroup>
        <TrailFieldGroup label="Altitudes">{altitudeFields.map(numberField)}</TrailFieldGroup>
        <TrailFieldGroup label="Dates et heures">
          {dateFields.map(([key, label]) => {
            const id = fieldId(key)
            const error = errors?.[id]
            const timestamp = trail[key]
            return (
              <Field key={key} label={`${label} (heure locale)`} htmlFor={id} error={error} className={pairedFieldClass}>
                <Input id={id} type="datetime-local" step={1}
                  value={timestamp ? `${toInputDateTime(timestamp)}:${String(new Date(timestamp).getSeconds()).padStart(2, '0')}` : ''}
                  invalid={Boolean(error)} describedBy={error ? `${id}-err` : undefined}
                  onChange={event => {
                    const date = new Date(event.target.value)
                    onChange({ trail: { ...trail, [key]: Number.isFinite(date.getTime()) ? date.toISOString() : null } })
                  }} />
              </Field>
            )
          })}
        </TrailFieldGroup>
        <Field label="Description du parcours" htmlFor={fieldId('description')} className="col-span-full min-w-0">
          <Textarea id={fieldId('description')} value={trail.description} maxLength={4000}
            onChange={event => onChange({ trail: { ...trail, description: event.target.value } })} />
        </Field>
        <fieldset className="col-span-full grid min-w-0 gap-3 @lg/trail:grid-cols-2">
          <legend className="mb-2 font-bold text-forest">Informations visibles dans l’article</legend>
          {visibilityGroups.map(([label, fields]) => (
            <fieldset key={label} className={visibilityGroupClass}>
              <legend className="px-1 font-bold">{label}</legend>
              {fields.map(([key, fieldLabel]) => visibilityOption(key, fieldLabel))}
            </fieldset>
          ))}
          <fieldset className={`col-span-full ${visibilityGroupClass}`}>
            <legend className="px-1 font-bold">Carte du parcours</legend>
            {visibilityOption('map', 'Afficher la carte')}
            <fieldset className="min-w-0 space-y-1 disabled:opacity-60" disabled={!visibility.map}>
              <legend className="sr-only">Options de la carte</legend>
              <label className="flex min-h-11 items-center gap-2">
                <input type="checkbox" checked={settings.slopes} className="h-5 w-5 shrink-0 accent-forest"
                  onChange={event => onChange({ mapSettings: { ...settings, slopes: event.target.checked,
                    initialMode: event.target.checked ? settings.initialMode : 'classic' } })} />
                Autoriser les pentes en couleur
              </label>
              <label className="flex min-h-11 items-center gap-2">
                <input type="checkbox" checked={settings.profile} className="h-5 w-5 shrink-0 accent-forest"
                  onChange={event => onChange({ mapSettings: { ...settings, profile: event.target.checked } })} />
                Autoriser le profil altimétrique
              </label>
              <Field label="Mode initial de la carte" htmlFor={fieldId('map-mode')} required>
                <Select id={fieldId('map-mode')} value={settings.initialMode} className="max-w-xs"
                  onChange={event => onChange({ mapSettings: { ...settings, initialMode: event.target.value === 'slopes' ? 'slopes' : 'classic' } })}>
                  <option value="classic">Tracé classique</option>
                  <option value="slopes" disabled={!settings.slopes}>Pentes en couleur</option>
                </Select>
              </Field>
            </fieldset>
          </fieldset>
          <fieldset className={`col-span-full ${visibilityGroupClass}`} aria-describedby={fieldId('download-hint')}>
            <legend className="px-1 font-bold">Téléchargement</legend>
            {visibilityOption('download', 'Autoriser le téléchargement GPX')}
            <p id={fieldId('download-hint')} className="mb-2 text-sm text-mist">Réservé aux membres connectés dont le compte est actif.</p>
            <GpxMetadataNotice metadata={altitude?.fileMetadata} visibility={visibility} />
          </fieldset>
        </fieldset>
        {visibility.map && (block.mediaId || block.mapPreview) && <div className="col-span-full">
          <TrailMap key={`${block.mediaId}-${settings.initialMode}-${settings.slopes}-${settings.profile}`}
            preview={block.mapPreview} path={block.mediaId ? `/admin/content/gpx/${block.mediaId}/preview` : undefined} secure
            settings={settings} showDistance={visibility.distance} showTimes={visibility.departure || visibility.arrival}
            showAltitude={visibility.elevationMin || visibility.elevationMax || settings.profile} />
        </div>}
      </fieldset>
    </div>
  )
}
