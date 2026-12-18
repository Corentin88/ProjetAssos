import { useState } from 'react'
import type { FormEvent } from 'react'
import { RotateCcw, Save } from 'lucide-react'
import { Alert } from '../ui/feedback'
import { Button, Field, Input, Textarea } from '../ui/form'
import { ConfirmDialog } from '../ui/overlay'
import { useToast } from '../../hooks/useToast'
import { ApiError, authErrorMessage, protectedRequest } from '../../lib/auth'
import { useResource } from '../../lib/community'
import { formatDateTime } from '../../lib/format'
import { pageTextsPath } from '../../lib/pageTexts'
import type { AdminPageTexts, EditablePage, PageTexts } from '../../lib/pageTexts'
import { invalidatePublicContent } from '../../lib/publicContent'

/** Libellé compréhensible et aide éventuelle de chaque texte, dans l'ordre d'affichage du formulaire. */
export type PageTextLabels<P extends EditablePage> = Record<keyof PageTexts[P], { label: string; hint?: string }>

interface PageTextsFormProps<P extends EditablePage> {
  page: P
  labels: PageTextLabels<P>
  /** Titre de la section ; absent quand le parent l'affiche déjà (zone dépliable). */
  titre?: string
  description: string
}

/**
 * Formulaire des textes de présentation d'une page publique, intégré à l'onglet d'administration
 * de la page. Les valeurs d'origine, les longueurs maximales et le caractère obligatoire de chaque
 * texte viennent de l'API ; l'enregistrement renvoie la révision lue pour détecter une modification
 * concurrente (409).
 */
export function PageTextsForm<P extends EditablePage>({ page, ...props }: PageTextsFormProps<P>) {
  const { data, error, refresh } = useResource<AdminPageTexts<P>>(pageTextsPath(page), true)
  // Après un enregistrement, la réponse de l'API remplace la lecture initiale.
  const [saved, setSaved] = useState<AdminPageTexts<P>>()
  const current = saved ?? data
  if (error) return <Alert kind="erreur" title="Textes indisponibles">{error}</Alert>
  if (!current) return <p role="status">Chargement des textes…</p>
  return <PageTextsEditor key={current.revision} {...props} initial={current} onSaved={setSaved}
    onReload={async () => { setSaved(undefined); await refresh() }} />
}

function PageTextsEditor<P extends EditablePage>({ initial, labels, titre, description, onSaved, onReload }:
  Omit<PageTextsFormProps<P>, 'page'> & {
    initial: AdminPageTexts<P>
    onSaved: (texts: AdminPageTexts<P>) => void
    onReload: () => Promise<void>
  }) {
  const [values, setValues] = useState<Record<string, string>>(initial.texts)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [failure, setFailure] = useState('')
  const [conflict, setConflict] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirmRestore, setConfirmRestore] = useState(false)
  const { toast } = useToast()
  const path = pageTextsPath(initial.page)
  const id = (key: string) => `textes-${initial.page}-${key}`

  /** Enregistrement ou restauration : même traitement des réponses et des erreurs. */
  async function send(write: () => Promise<AdminPageTexts<P>>, success: string) {
    setSaving(true)
    setFailure('')
    setConflict(false)
    try {
      onSaved(await write())
      // Les pages publiques relisent leurs textes au prochain affichage.
      invalidatePublicContent()
      toast(success)
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409) setConflict(true)
      else setFailure(authErrorMessage(reason))
    } finally {
      setSaving(false)
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    const missing = Object.fromEntries(initial.fields
      .filter(field => field.required && !values[field.key].trim())
      .map(field => [field.key, 'Saisissez ce titre : il ne peut pas rester vide.']))
    setErrors(missing)
    const first = initial.fields.find(field => missing[field.key])
    if (first) {
      document.getElementById(id(first.key))?.focus()
      return
    }
    void send(() => protectedRequest(path, 'PUT', { texts: values, expectedRevision: initial.revision }),
      'Textes enregistrés : ils sont visibles sur le site.')
  }

  function restore() {
    setConfirmRestore(false)
    void send(() => protectedRequest(`${path}?expectedRevision=${initial.revision}`, 'DELETE'),
      'Textes d’origine rétablis sur le site.')
  }

  return (
    <form onSubmit={save} noValidate aria-labelledby={titre ? `${id('titre')}` : undefined}>
      <fieldset disabled={saving} className="carte grid min-w-0 gap-5 p-4 sm:p-6">
        {titre && <h2 id={id('titre')} className="text-xl text-forest">{titre}</h2>}
        <p className="text-[0.9375rem] text-mist">
          {description} Les boutons, menus et messages du site ne sont pas modifiables ici.
        </p>
        {initial.fields.map(field => {
          const { label, hint } = labels[field.key]
          const fieldId = id(field.key)
          const help = `${hint ? `${hint} ` : ''}${field.max} caractères au maximum. Texte d’origine : « ${field.fallback} ».`
          const control = {
            id: fieldId, required: field.required, maxLength: field.max, value: values[field.key],
            invalid: Boolean(errors[field.key]),
            describedBy: `${fieldId}-hint${errors[field.key] ? ` ${fieldId}-err` : ''}`,
          }
          const change = (value: string) => setValues(previous => ({ ...previous, [field.key]: value }))
          return (
            <Field key={field.key} label={label} htmlFor={fieldId} required={field.required} hint={help} error={errors[field.key]}>
              {field.multiline
                ? <Textarea {...control} rows={3} onChange={event => change(event.target.value)} />
                : <Input {...control} onChange={event => change(event.target.value)} />}
            </Field>
          )
        })}
        {conflict && (
          <Alert kind="erreur" title="Textes modifiés entre-temps">
            <p>Un autre administrateur a enregistré ces textes après leur ouverture. Rechargez-les pour voir la version actuelle :
              vos saisies non enregistrées seront perdues.</p>
            <Button variant="secondaire" size="petit" className="mt-3" onClick={() => void onReload()}>Recharger les textes</Button>
          </Alert>
        )}
        {failure && <Alert kind="erreur" title="Textes non enregistrés">{failure}</Alert>}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit">
            <Save aria-hidden="true" className="h-5 w-5" /> {saving ? 'Enregistrement…' : 'Enregistrer les textes'}
          </Button>
          <Button variant="fantome" disabled={!initial.customized} onClick={() => setConfirmRestore(true)}>
            <RotateCcw aria-hidden="true" className="h-5 w-5" /> Rétablir les textes d’origine
          </Button>
          <p className="text-[0.9375rem] text-mist">
            {initial.updatedAt ? `Textes personnalisés le ${formatDateTime(initial.updatedAt)}.` : 'Textes d’origine du site.'}
          </p>
        </div>
      </fieldset>
      <ConfirmDialog open={confirmRestore} onClose={() => setConfirmRestore(false)} onConfirm={restore}
        title="Rétablir les textes d’origine ?" confirmLabel="Rétablir les textes" busy={saving}>
        <p>Les textes personnalisés de cette page seront remplacés par les textes d’origine du site, immédiatement visibles par les visiteurs.</p>
      </ConfirmDialog>
    </form>
  )
}
