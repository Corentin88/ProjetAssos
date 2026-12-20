import { useEffect, useId, useState } from 'react'
import type { FormEvent } from 'react'
import type { LibraryDetails, LibraryImage, MediaReplacementPlan } from '../../types'
import { ApiError, authErrorMessage } from '../../lib/auth'
import { mediaReplacementPlan, replaceMedia, replaceMediaWithExisting } from '../../lib/content'
import { imageAccept, imageFileError, imageMaxMiB } from '../../lib/imageFiles'
import { ContentImage } from '../content/ContentImage'
import { Alert } from '../ui/feedback'
import { Button, Field, Input } from '../ui/form'
import { Modal } from '../ui/overlay'
import { MediaPicker } from './MediaPicker'

type Mode = 'file' | 'existing'

const plural = (count: number, singular: string, pluralForm = `${singular}s`) => `${count} ${count > 1 ? pluralForm : singular}`

/** Contenus concernés par l'aperçu, en phrases courtes. */
function replaceableLines(plan: MediaReplacementPlan) {
  const { replaceable } = plan
  return [
    replaceable.articles.length > 0 && plural(replaceable.articles.length, 'article') + ' (versions en ligne et brouillons)',
    replaceable.association > 0 && 'Page L’association',
    replaceable.categoryVisuals.length > 0 && `Visuel de catégorie : ${replaceable.categoryVisuals.join(', ')}`,
    replaceable.categoryDefaultCovers.length > 0 && `Couverture de catégorie : ${replaceable.categoryDefaultCovers.join(', ')}`,
    replaceable.homeBanner > 0 && 'Bannière de la page d’accueil',
    replaceable.defaultArticleCover && 'Image par défaut des articles',
  ].filter((line): line is string => Boolean(line))
}

function protectedLines(plan: MediaReplacementPlan) {
  const { protected: kept } = plan
  return [
    ...kept.trashedArticles.map(article => `Article dans la corbeille : ${article.titre.trim() || 'Article sans titre'} (conservé à l’identique pour une restauration)`),
    kept.avatars > 0 && `${plural(kept.avatars, 'avatar')} de compte (données personnelles, jamais modifiées)`,
    kept.homeBannerDuplicate && 'Bannière de la page d’accueil : l’image choisie y figure déjà et n’y sera pas ajoutée une seconde fois',
  ].filter((line): line is string => Boolean(line))
}

/**
 * Remplacement d'une image : par un fichier importé (même média, nouveau fichier, comportement historique)
 * ou par une image déjà présente dans la médiathèque (les références désignent l'image choisie).
 */
export function MediaReplaceDialog({ item, onClose, onDone }: {
  item: LibraryDetails & { type: 'IMAGE' }
  onClose: () => void
  onDone: (message: string) => Promise<void>
}) {
  const id = useId()
  const [mode, setMode] = useState<Mode>('file')
  const [file, setFile] = useState<File>()
  const [target, setTarget] = useState<LibraryImage>()
  // Le sélecteur s'ouvre par-dessus cette fenêtre (les fenêtres natives s'empilent).
  const [picking, setPicking] = useState(false)
  const [plan, setPlan] = useState<MediaReplacementPlan>()
  const [planError, setPlanError] = useState('')
  const [planVersion, setPlanVersion] = useState(0)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // Aperçu relu à chaque choix d'image (et après un refus pour changement concurrent).
  useEffect(() => {
    if (!target) return
    let active = true
    setPlan(undefined)
    setPlanError('')
    setConfirmed(false)
    mediaReplacementPlan(item.id, target.id)
      .then(result => { if (active) setPlan(result) })
      .catch(reason => { if (active) setPlanError(authErrorMessage(reason)) })
    return () => { active = false }
  }, [item.id, target, planVersion])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setError('')
    if (mode === 'file') {
      const invalid = file && imageFileError(file, imageMaxMiB.library)
      if (invalid || !file) {
        setError(invalid || 'Choisissez un fichier image.')
        return
      }
    } else if (!target || !plan || !confirmed) return
    setBusy(true)
    try {
      if (mode === 'file') {
        await replaceMedia(item.id, file!)
        await onDone('Image remplacée.')
      } else {
        const result = await replaceMediaWithExisting(item.id, target!.id, plan!.replaceableCount)
        await onDone(`Image remplacée dans ${plural(result.replaced, 'référence')}.`
          + (result.protectedCount ? ` ${plural(result.protectedCount, 'référence protégée')} conserve${result.protectedCount > 1 ? 'nt' : ''} l’image d’origine.` : ''))
      }
    } catch (reason) {
      setError(authErrorMessage(reason))
      // Contenus modifiés entre-temps : nouvel aperçu, nouvelle confirmation.
      if (reason instanceof ApiError && reason.status === 409) setPlanVersion(version => version + 1)
    } finally {
      setBusy(false)
    }
  }

  const lines = plan ? replaceableLines(plan) : []
  const kept = plan ? protectedLines(plan) : []
  const canSubmit = mode === 'file' ? Boolean(file) : Boolean(plan && plan.replaceableCount > 0 && confirmed)

  return <>
    <Modal open onClose={() => { if (!busy) onClose() }} title="Remplacer l’image" size="large" preventClose={busy}>
      <form onSubmit={submit}>
        {error && <Alert kind="erreur" title="Remplacement incomplet">{error}</Alert>}
        <fieldset disabled={busy} aria-busy={busy} className="mt-3 flex min-w-0 flex-col gap-4">
          <legend className="sr-only">Remplacer l’image « {item.nom} »</legend>
          <fieldset className="grid min-w-0 gap-2">
            <legend className="mb-2 font-bold">Source de la nouvelle image</legend>
            {([
              ['file', 'Importer un fichier depuis l’ordinateur', 'L’image garde son nom et ses références ; seul son fichier change, partout où elle est utilisée.'],
              ['existing', 'Choisir une image existante de la médiathèque', 'Les contenus utiliseront l’image choisie. Aucun fichier n’est copié et l’image actuelle est conservée.'],
            ] as const).map(([value, label, hint]) => <label key={value}
              className={`flex min-w-0 cursor-pointer items-start gap-3 rounded-xl border p-3 ${mode === value ? 'border-forest ring-2 ring-forest' : 'border-line'}`}>
              <input type="radio" name={`${id}-mode`} value={value} checked={mode === value} onChange={() => { setMode(value); setError('') }}
                className="mt-1 size-5 shrink-0 accent-forest" aria-describedby={`${id}-${value}-hint`} />
              <span className="min-w-0">
                <span className="block font-bold">{label}</span>
                <span id={`${id}-${value}-hint`} className="block text-sm text-mist">{hint}</span>
              </span>
            </label>)}
          </fieldset>

          {mode === 'file' ? <Field label="Nouveau fichier" htmlFor={`${id}-file`} required
            hint={`JPEG, PNG, WebP, AVIF et GIF — ${imageMaxMiB.library} Mio maximum. GIF et WebP animés acceptés.`}>
            <Input id={`${id}-file`} required type="file" accept={imageAccept} onChange={event => setFile(event.target.files?.[0])} />
          </Field> : <div className="grid min-w-0 gap-3">
            {target ? <div className="flex min-w-0 flex-wrap items-center gap-3 rounded-xl border border-line p-3">
              <ContentImage src={target.thumbnail} alt="" className="h-24 w-32 shrink-0 rounded-lg bg-sand object-contain" />
              <div className="min-w-0 flex-1">
                <p className="text-sm text-mist">Image de remplacement</p>
                <p className="font-bold [overflow-wrap:anywhere]">{target.nom}</p>
              </div>
              <Button variant="secondaire" size="petit" onClick={() => setPicking(true)}>Choisir une autre image</Button>
            </div> : <Button variant="secondaire" className="justify-self-start" onClick={() => setPicking(true)}>Choisir dans la médiathèque</Button>}

            {target && !plan && !planError && <p role="status">Recherche des contenus concernés…</p>}
            {planError && <Alert kind="erreur" title="Aperçu indisponible">{planError}</Alert>}
            {plan && <div className="grid min-w-0 gap-3">
              {plan.replaceableCount > 0 ? <div>
                <p role="status" className="font-bold">{plural(plan.replaceableCount, 'référence sera remplacée', 'références seront remplacées')} :</p>
                <ul className="mt-1 list-disc pl-5 [overflow-wrap:anywhere]">{lines.map(line => <li key={line}>{line}</li>)}</ul>
              </div> : <Alert kind="info" title="Aucun contenu modifiable">Aucun contenu modifiable n’utilise cette image.</Alert>}
              {kept.length > 0 && <div>
                <p className="font-bold">{plural(plan.protectedCount, 'référence protégée conservera', 'références protégées conserveront')} l’image actuelle :</p>
                <ul className="mt-1 list-disc pl-5 [overflow-wrap:anywhere]">{kept.map(line => <li key={line}>{line}</li>)}</ul>
              </div>}
              <p className="text-sm">L’image actuelle « {item.nom} » restera dans la médiathèque{kept.length ? ' et ne pourra pas être supprimée tant que ces références existent' : ''}.
                Les textes alternatifs saisis dans les contenus sont conservés : vérifiez qu’ils décrivent bien la nouvelle image.</p>
            </div>}
            {plan && plan.replaceableCount > 0 && <label className="flex items-start gap-3 font-bold">
              <input type="checkbox" required checked={confirmed} onChange={event => setConfirmed(event.target.checked)} className="mt-1 size-5 shrink-0 accent-forest" />
              Je confirme le remplacement dans tous les contenus listés.
            </label>}
          </div>}

          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="blanc" onClick={onClose}>Annuler</Button>
            <Button type="submit" disabled={busy || !canSubmit}>
              {busy ? 'Enregistrement…' : mode === 'file' ? 'Enregistrer' : 'Remplacer partout'}
            </Button>
          </div>
        </fieldset>
      </form>
    </Modal>
    <MediaPicker open={picking} type="IMAGE" importable={false} excludeId={item.id} titre="Choisir l’image de remplacement"
      selectionActive={target?.id} onClose={() => setPicking(false)}
      onChoose={media => { if (media.type === 'IMAGE') setTarget(media) }} />
  </>
}
