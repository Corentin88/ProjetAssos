import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { CalendarClock, Eye, Pencil, Power, PowerOff, Sparkles, Trash2, Zap } from 'lucide-react'
import { AdminPageHead } from '../../components/layout/AdminLayout'
import { Alert, Badge, EmptyState } from '../../components/ui/feedback'
import { Button, Checkbox, Field, Input, Select } from '../../components/ui/form'
import { ConfirmDialog, Modal } from '../../components/ui/overlay'
import { useToast } from '../../hooks/useToast'
import { authErrorMessage, protectedRequest } from '../../lib/auth'
import { useResource } from '../../lib/community'
import { useThemeArt } from '../../decorations/art'
import { BannerFrameArt, Emblem, Strip } from '../../decorations/Decorations'
import { previewUrl, refreshDecoration } from '../../decorations/store'
import { decorationTheme, decorationThemes, placementLabels } from '../../decorations/themes'
import type { ActiveDecoration, DecorationThemeId } from '../../decorations/themes'
import {
  findConflict, formatPeriod, formFromSchedule, formRule, initialForm, maxDecorationMessage, parisToday,
  schedulePayload, validateForm,
} from '../../decorations/schedule'
import type { DecorationList, DecorationSchedule, FormMode, ScheduleForm } from '../../decorations/schedule'

const modes: { id: FormMode; label: string }[] = [
  { id: 'IMMEDIATE', label: 'Activer maintenant' },
  { id: 'SCHEDULED', label: 'Programmer' },
]

const stateBadges = {
  active: { label: 'Active', variant: 'vert' },
  upcoming: { label: 'Programmée', variant: 'bleu-vert' },
  finished: { label: 'Terminée', variant: 'gris' },
  disabled: { label: 'Désactivée', variant: 'rouge' },
} as const

/** Ouvre le site public dans un nouvel onglet avec cette décoration en aperçu ; rien n'est enregistré. */
function openPreview(decoration: ActiveDecoration) {
  window.open(previewUrl(decoration), '_blank', 'noopener')
}

function previewOf(form: Pick<ScheduleForm, 'theme' | 'message' | 'placements' | 'animations'>): ActiveDecoration {
  return { theme: form.theme, message: form.message.trim(), placements: form.placements, animations: form.animations }
}

function schedulePeriod(schedule: DecorationSchedule) {
  return formatPeriod(schedule.startDate, schedule.endDate)
}

/** Vignette statique du thème : les véritables illustrations, sans animation. */
function ThemeThumbnail({ theme }: { theme: DecorationThemeId }) {
  const art = useThemeArt(theme)
  const strip = art?.garland ?? art?.footer
  return <div aria-hidden="true" className="deco-root relative h-28 overflow-hidden rounded-lg border border-line bg-sand">
    {strip && <div className="absolute inset-x-0 top-0"><Strip style={strip} height={26} /></div>}
    {art && <div className="absolute inset-y-0 left-0 w-3/5 overflow-hidden bg-forest-dark"><BannerFrameArt frame={art.banner} /></div>}
    <div className="absolute right-3 top-1/2 grid h-14 w-14 -translate-y-1/2 place-items-center rounded-full bg-white shadow-sm">
      <Emblem theme={theme} className="h-10 w-10" />
    </div>
  </div>
}

export function DecorationsAdmin() {
  const { toast } = useToast()
  const { data, error, refresh } = useResource<DecorationList>('/admin/decorations', true)
  const [editing, setEditing] = useState<{ id?: string; form: ScheduleForm }>()
  const [removing, setRemoving] = useState<DecorationSchedule>()
  const [busy, setBusy] = useState(false)
  const today = data?.today ?? parisToday()
  const schedules = data?.schedules ?? []
  const active = schedules.find(schedule => schedule.state === 'active')
  const upcoming = schedules.filter(schedule => schedule.state === 'upcoming')
  const past = schedules.filter(schedule => schedule.state === 'finished' || schedule.state === 'disabled')

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true)
    try {
      await action()
      toast(success)
      await refresh()
      // Les pages publiques ouvertes dans cet onglet suivent immédiatement le changement.
      void refreshDecoration()
      return true
    } catch (failure) {
      toast(authErrorMessage(failure), 'erreur')
      return false
    } finally {
      setBusy(false)
    }
  }

  const setEnabled = (schedule: DecorationSchedule, enabled: boolean) => run(
    () => protectedRequest(`/admin/decorations/${schedule.id}/state`, 'PATCH', { enabled }),
    enabled ? 'Décoration réactivée.' : 'Décoration désactivée.',
  )

  const actions = (schedule: DecorationSchedule) => <div className="flex flex-wrap gap-2">
    <Button size="petit" variant="secondaire" onClick={() => setEditing({ id: schedule.id, form: formFromSchedule(schedule) })}>
      <Pencil aria-hidden="true" className="h-4 w-4" /> Modifier
    </Button>
    <Button size="petit" variant="secondaire" onClick={() => openPreview(previewOf(schedule))}>
      <Eye aria-hidden="true" className="h-4 w-4" /> Prévisualiser
    </Button>
    {schedule.enabled
      ? <Button size="petit" variant="blanc" disabled={busy} onClick={() => void setEnabled(schedule, false)}>
        <PowerOff aria-hidden="true" className="h-4 w-4" /> Désactiver
      </Button>
      : <Button size="petit" variant="blanc" disabled={busy} onClick={() => void setEnabled(schedule, true)}>
        <Power aria-hidden="true" className="h-4 w-4" /> Réactiver
      </Button>}
    <Button size="petit" variant="danger" disabled={busy} onClick={() => setRemoving(schedule)}>
      <Trash2 aria-hidden="true" className="h-4 w-4" /> Supprimer
    </Button>
  </div>

  return <>
    <AdminPageHead titre="Décorations événementielles"
      description="Décorez temporairement le site public pour une fête ou un changement de saison. Une seule décoration est active à la fois : deux périodes ne peuvent jamais se chevaucher." />
    <div className="mx-auto grid max-w-6xl gap-8 px-4 py-8 md:px-8">
      {error && <Alert kind="erreur" title="Impossible de charger les décorations"><p>{error}</p></Alert>}

      <section aria-labelledby="deco-actuelle" className="carte grid gap-3 p-4 sm:p-6">
        <h2 id="deco-actuelle" className="text-xl text-forest">État actuel</h2>
        {!data ? <p role="status">Chargement…</p> : active ? <div className="grid gap-3 sm:grid-cols-[6rem_minmax(0,1fr)] sm:items-center">
          <Emblem theme={active.theme} className="h-16 w-16" />
          <div className="grid gap-2">
            <p className="flex flex-wrap items-center gap-2 text-lg font-bold">
              {decorationTheme(active.theme)?.name} — {schedulePeriod(active)} <Badge variant="vert">Active</Badge>
            </p>
            {active.message && <p>Message : « {active.message} »</p>}
            {actions(active)}
          </div>
        </div> : <p>Aucune décoration n’est active aujourd’hui ({formatPeriod(today, today).slice(3)}). Le site s’affiche normalement.</p>}
      </section>

      <ScheduleTable title="Prochaines programmations" id="deco-prochaines" schedules={upcoming} actions={actions}
        empty="Aucune décoration programmée." />
      <ScheduleTable title="Programmations terminées ou désactivées" id="deco-passees" schedules={past} actions={actions}
        empty="Aucune programmation terminée ou désactivée." />

      <section aria-labelledby="deco-catalogue" className="grid gap-4">
        <div>
          <h2 id="deco-catalogue" className="text-xl text-forest">Catalogue des thèmes</h2>
          <p className="text-mist">Chaque thème a un rendu unique. Choisissez ensuite ses emplacements, son message et ses dates.</p>
        </div>
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {decorationThemes.map(theme => <li key={theme.id} className="carte grid content-start gap-3 p-4">
            <ThemeThumbnail theme={theme.id} />
            <div>
              <h3 className="text-lg text-forest">{theme.name}</h3>
              <p className="text-sm text-mist">{theme.description}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="petit" variant="secondaire" onClick={() => openPreview(previewOf({ ...initialForm(theme.id, today), message: theme.message }))}>
                <Eye aria-hidden="true" className="h-4 w-4" /> Prévisualiser
              </Button>
              <Button size="petit" variant="secondaire" onClick={() => setEditing({ form: initialForm(theme.id, today) })}>
                <CalendarClock aria-hidden="true" className="h-4 w-4" /> Programmer
              </Button>
              <Button size="petit" variant="blanc" onClick={() => setEditing({ form: initialForm(theme.id, today, true) })}>
                <Zap aria-hidden="true" className="h-4 w-4" /> Activer
              </Button>
            </div>
          </li>)}
        </ul>
      </section>
    </div>

    {editing && <ScheduleDialog key={editing.id ?? editing.form.theme} id={editing.id} initial={editing.form} today={today}
      others={schedules.filter(schedule => schedule.enabled && schedule.id !== editing.id)}
      enabled={!editing.id || schedules.some(schedule => schedule.id === editing.id && schedule.enabled)}
      onClose={() => setEditing(undefined)}
      onSaved={async message => {
        setEditing(undefined)
        toast(message)
        await refresh()
        void refreshDecoration()
      }} />}

    <ConfirmDialog open={Boolean(removing)} onClose={() => setRemoving(undefined)} destructive busy={busy}
      title="Supprimer cette programmation ?" confirmLabel="Supprimer"
      onConfirm={() => {
        const target = removing
        if (!target) return
        void run(() => protectedRequest(`/admin/decorations/${target.id}`, 'DELETE'), 'Programmation supprimée.')
          .then(done => { if (done) setRemoving(undefined) })
      }}>
      <p>La programmation « {removing && decorationTheme(removing.theme)?.name} » sera supprimée définitivement. Les autres programmations ne changent pas.</p>
    </ConfirmDialog>
  </>
}

function ScheduleTable({ title, id, schedules, actions, empty }: {
  title: string; id: string; schedules: DecorationSchedule[]; actions: (schedule: DecorationSchedule) => ReactNode; empty: string
}) {
  return <section aria-labelledby={id} className="grid gap-3">
    <h2 id={id} className="text-xl text-forest">{title}</h2>
    {!schedules.length ? <EmptyState icon={Sparkles} title={empty} /> : <ul className="grid gap-3">
      {schedules.map(schedule => {
        const badge = stateBadges[schedule.state]
        return <li key={schedule.id} className="carte grid gap-3 p-4 md:grid-cols-[3rem_minmax(0,1fr)] md:items-start">
          <Emblem theme={schedule.theme} className="h-10 w-10" />
          <div className="grid min-w-0 gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg text-forest">{decorationTheme(schedule.theme)?.name}</h3>
              <Badge variant={badge.variant}>{badge.label}</Badge>
            </div>
            <p>{schedule.endDate ? schedulePeriod(schedule) : schedule.enabled ? schedulePeriod(schedule) : 'Activation manuelle'}</p>
            <p className="text-sm text-mist">
              {schedule.placements.map(placement => placementLabels[placement]).join(', ')}
              {schedule.animations ? ' · animations activées' : ' · sans animation'}
              {schedule.message ? ` · « ${schedule.message} »` : ''}
            </p>
            {actions(schedule)}
          </div>
        </li>
      })}
    </ul>}
  </section>
}

function ScheduleDialog({ id, initial, today, others, enabled, onClose, onSaved }: {
  id?: string
  initial: ScheduleForm
  today: string
  others: DecorationSchedule[]
  enabled: boolean
  onClose: () => void
  onSaved: (message: string) => Promise<void>
}) {
  const fieldId = useId()
  const [form, setForm] = useState(initial)
  const [submitted, setSubmitted] = useState(false)
  const [serverError, setServerError] = useState('')
  const [saving, setSaving] = useState(false)
  const theme = decorationTheme(form.theme)!
  const errors = submitted ? validateForm(form, today) : {}
  const update = (values: Partial<ScheduleForm>) => { setForm(previous => ({ ...previous, ...values })); setServerError('') }
  const conflict = !enabled || Object.keys(validateForm(form, today)).length ? null
    : findConflict(formRule(form, today), others, today)
  async function save() {
    setSubmitted(true)
    const found = validateForm(form, today)
    if (Object.keys(found).length) {
      requestAnimationFrame(() => document.getElementById(`${fieldId}-${Object.keys(found)[0]}`)?.focus())
      return
    }
    setSaving(true)
    try {
      const payload = schedulePayload(form)
      await protectedRequest(id ? `/admin/decorations/${id}` : '/admin/decorations', id ? 'PUT' : 'POST', payload)
      await onSaved(id ? 'Programmation modifiée.' : form.mode === 'IMMEDIATE' ? 'Décoration activée.' : 'Décoration programmée.')
    } catch (failure) {
      setServerError(authErrorMessage(failure))
    } finally {
      setSaving(false)
    }
  }

  const f = (name: string) => `${fieldId}-${name}`
  return <Modal open size="large" onClose={onClose} title={id ? 'Modifier la décoration' : 'Configurer la décoration'} footer={<>
    <Button variant="secondaire" onClick={() => openPreview(previewOf(form))}><Eye aria-hidden="true" className="h-4 w-4" /> Prévisualiser</Button>
    <Button variant="blanc" onClick={onClose}>Annuler</Button>
    <Button onClick={() => void save()} disabled={saving || Boolean(conflict)}>{form.mode === 'IMMEDIATE' && !id ? 'Activer' : 'Enregistrer'}</Button>
  </>}>
    <div className="grid gap-4">
      {serverError && <Alert kind="erreur" title="Enregistrement refusé"><p>{serverError}</p></Alert>}
      <Field label="Thème" htmlFor={f('theme')} showOptional={false}>
        <Select id={f('theme')} value={form.theme} onChange={event => {
          const next = initialForm(event.target.value as DecorationThemeId, today, form.mode === 'IMMEDIATE')
          // Les dates saisies sont conservées ; emplacements et animations suivent le nouveau thème.
          update({ theme: next.theme, placements: next.placements, animations: next.animations })
        }}>
          {decorationThemes.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
        </Select>
      </Field>

      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="mb-1 font-bold">Mode d’activation</legend>
        {modes.map(mode => <label key={mode.id} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2">
          <input type="radio" name={f('mode')} className="h-4 w-4 accent-forest" checked={form.mode === mode.id}
            onChange={() => update({ mode: mode.id })} />
          <span>{mode.label}</span>
        </label>)}
      </fieldset>

      {form.mode === 'SCHEDULED' ? <div className="grid items-start gap-3 sm:grid-cols-2">
        <Field label="Date de début" htmlFor={f('startDate')} showOptional={false} error={errors.startDate}>
          <Input id={f('startDate')} required invalid={Boolean(errors.startDate)}
            describedBy={errors.startDate ? `${f('startDate')}-err` : undefined} type="date" value={form.startDate} onChange={event => update({ startDate: event.target.value })} />
        </Field>
        <Field label="Date de fin" htmlFor={f('endDate')} showOptional={false} error={errors.endDate}>
          <Input id={f('endDate')} required invalid={Boolean(errors.endDate)}
            describedBy={errors.endDate ? `${f('endDate')}-err` : undefined} type="date" value={form.endDate} onChange={event => update({ endDate: event.target.value })} />
        </Field>
        <p className="text-sm text-mist sm:col-span-2">Dates incluses, heure de Paris.</p>
      </div> : <p className="text-sm text-mist">La décoration reste active jusqu’à sa désactivation.</p>}

      {conflict && <Alert kind="attention" title="Chevauchement détecté">
        <p>Cette période chevauche « {decorationTheme(conflict.other.theme)?.name} » {conflict.theirs}. Modifiez les dates ou désactivez l’autre programmation.</p>
      </Alert>}

      <fieldset className="grid gap-1 sm:grid-cols-2">
        <legend className="font-bold">Emplacements décorés</legend>
        {errors.placements && <p role="alert" className="text-brique">{errors.placements}</p>}
        {theme.placements.map(placement => <Checkbox key={placement} id={f(`placement-${placement}`)}
          checked={form.placements.includes(placement)}
          onChange={event => update({ placements: event.target.checked
            ? [...form.placements, placement] : form.placements.filter(item => item !== placement) })}
          label={placementLabels[placement]} />)}
      </fieldset>

      {theme.animated ? <Checkbox id={f('animations')} checked={form.animations} onChange={event => update({ animations: event.target.checked })}
        label="Activer les animations" />
        : <p className="text-sm text-mist">Ce thème reste volontairement sobre et sans animation.</p>}

      <Field label="Message d’accueil" htmlFor={f('message')} error={errors.message}
        hint={`${maxDecorationMessage} caractères maximum.`}>
        <Input id={f('message')} describedBy={`${f('message')}-${errors.message ? 'err' : 'hint'}`}
          invalid={Boolean(errors.message)} value={form.message} maxLength={maxDecorationMessage}
          onChange={event => update({ message: event.target.value })} />
      </Field>
    </div>
  </Modal>
}

