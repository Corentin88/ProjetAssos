import { useState } from 'react'
import { protectedRequest } from '../../lib/auth'
import { actionLabels, targetLabels, journalActor, journalTarget, adminError } from '../../lib/admin'
import type { JournalEntry, JournalResult } from '../../lib/admin'
import { useDebouncedSearch, useListParams, usePagedResource } from '../../hooks/useAdminList'
import { Eraser, ScrollText, Trash2 } from 'lucide-react'
import { formatDateTime } from '../../lib/format'
import { AdminPageHead } from '../../components/layout/AdminLayout'
import { Alert, Badge, EmptyState } from '../../components/ui/feedback'
import { Button, Field, FilterBar, FilterField, Input, Select } from '../../components/ui/form'
import { ListPagination, PageSizeField } from '../../components/ui/nav'
import { ConfirmDialog } from '../../components/ui/overlay'
import { useToast } from '../../hooks/useToast'

const VARIANTS = {
  HOME_BANNER: 'gris',
  ACCOUNT: 'vert', ARTICLE: 'bleu-vert', CATEGORY: 'gris', TAG: 'gris', COMMENT: 'ocre',
  MEDIA: 'gris', ASSOCIATION: 'gris', CONTACT_MESSAGE: 'gris', ACTIVITY_LOG: 'rouge',
  DECORATION: 'gris', PAGE_TEXTS: 'gris', NEWSLETTER: 'gris',
} as const
const DEBUT = 'journal-debut'

/** Suppressions groupées : le mot à saisir renforce la confirmation d'une action irréversible. */
const GROUPEES = {
  filtrees: { mot: 'SUPPRIMER', titre: 'Supprimer les entrées filtrées ?', bouton: 'Supprimer les entrées' },
  toutes: { mot: 'VIDER', titre: 'Vider tout le journal ?', bouton: 'Vider le journal' },
} as const
type Groupee = keyof typeof GROUPEES

function borneLocale(value: string, lendemain = false) {
  const date = new Date(`${value}T00:00:00`)
  if (lendemain) date.setDate(date.getDate() + 1)
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined
}

const pluriel = (n: number) => `${n} entrée${n > 1 ? 's' : ''}`

/** Journal d'activité : consultation filtrée, suppression d'une entrée ou suppressions groupées,
 *  chacune étant elle-même inscrite au journal. */
export function JournalAdmin() {
  const { toast } = useToast()
  const { params, setParam, page, limit } = useListParams()
  const filtres = {
    actor: params.get('actor') ?? '', action: params.get('action') ?? '', target: params.get('target') ?? '',
    from: params.get('from') ?? '', before: params.get('before') ?? '', element: (params.get('element') ?? '').slice(0, 255),
  }
  const element = useDebouncedSearch(filtres.element)
  const [aSupprimer, setASupprimer] = useState<JournalEntry | null>(null)
  const [groupee, setGroupee] = useState<{ type: Groupee; nombre: number; filtres: URLSearchParams } | null>(null)
  const [motSaisi, setMotSaisi] = useState('')
  const [suppressionEnCours, setSuppressionEnCours] = useState(false)
  const [erreurSuppression, setErreurSuppression] = useState('')
  const from = filtres.from ? borneLocale(filtres.from) : undefined
  const before = filtres.before ? borneLocale(filtres.before, true) : undefined
  const datesInvalides = Boolean((filtres.from && !from) || (filtres.before && !before) || (from && before && from >= before))
  // Critères envoyés à l'API, communs à la lecture et à la suppression filtrée.
  const criteres = new URLSearchParams()
  for (const field of ['actor', 'action', 'target'] as const) {
    if (filtres[field]) criteres.set(field, filtres[field])
  }
  if (element.applied) criteres.set('element', element.applied)
  if (from) criteres.set('from', from)
  if (before) criteres.set('before', before)
  const filtreActif = criteres.size > 0
  const query = new URLSearchParams({ page: String(page), limit: String(limit) })
  criteres.forEach((value, key) => query.set(key, value))
  const { data, shown, error, refresh } = usePagedResource<JournalResult>(
    datesInvalides || element.pending ? undefined : `/admin/journal?${query}`, page, setParam,
  )
  const changerFiltre = (key: keyof typeof filtres, value: string) => setParam(key, value)

  const supprimer = async () => {
    if (!aSupprimer || suppressionEnCours) return
    setSuppressionEnCours(true)
    setErreurSuppression('')
    try {
      await protectedRequest(`/admin/journal/${aSupprimer.id}`, 'DELETE', { confirmed: true })
      setASupprimer(null)
      // Si l'entrée était la dernière de sa page, l'API renvoie la page précédente.
      await refresh()
      toast('Entrée supprimée. La suppression est inscrite au journal.', 'info')
    } catch (error) { setErreurSuppression(adminError(error)) }
    finally { setSuppressionEnCours(false) }
  }

  const ouvrirGroupee = (type: Groupee) => {
    if (!shown) return
    setErreurSuppression('')
    setMotSaisi('')
    // Les critères sont figés à l'ouverture : la suppression porte sur ce qui a été annoncé.
    setGroupee({ type, nombre: type === 'toutes' ? shown.totals.tous : shown.total, filtres: new URLSearchParams(criteres) })
  }

  const supprimerGroupee = async () => {
    if (!groupee || suppressionEnCours || motSaisi.trim() !== GROUPEES[groupee.type].mot) return
    setSuppressionEnCours(true)
    setErreurSuppression('')
    try {
      const { deleted } = groupee.type === 'toutes'
        ? await protectedRequest<{ deleted: number }>('/admin/journal/all', 'DELETE', { confirmation: 'VIDER' })
        : await protectedRequest<{ deleted: number }>(`/admin/journal?${groupee.filtres}`, 'DELETE', { confirmation: 'SUPPRIMER' })
      setGroupee(null)
      // Le nombre affiché est celui que le serveur a réellement supprimé.
      await refresh()
      toast(`${pluriel(deleted)} supprimée${deleted > 1 ? 's' : ''}. L'opération est inscrite au journal.`, 'info')
    } catch (error) { setErreurSuppression(adminError(error)) }
    finally { setSuppressionEnCours(false) }
  }

  const pagination = (label: string, position: 'haut' | 'bas') => <ListPagination info={error ? undefined : shown}
    count={shown?.entries.length ?? 0} noun="Entrées" label={label} onPageChange={number => setParam('page', String(number))}
    anchorId={position === 'haut' ? DEBUT : undefined} returnTo={position === 'bas' ? DEBUT : undefined} />

  return (
    <>
      <AdminPageHead
        titre="Journal d'activité"
        description="Retrouvez les actions importantes réalisées dans l'administration. Les entrées sont conservées sans limite de durée. Toute suppression d'entrées est elle-même inscrite au journal."
      >
        <Button variant="danger" disabled={!shown?.totals.tous} onClick={() => ouvrirGroupee('toutes')}>
          <Eraser aria-hidden="true" className="h-5 w-5" />
          Vider le journal
        </Button>
      </AdminPageHead>
      <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
        <FilterBar label="Filtrer le journal">
          <FilterField label="Auteur de l'action" htmlFor="j-admin">
            <Select id="j-admin" value={filtres.actor} onChange={(e) => changerFiltre('actor', e.target.value)}>
              <option value="">Tous</option>
              <option value="none">Action automatique ou compte supprimé</option>
              {filtres.actor && filtres.actor !== 'none' && !shown?.actors.some(actor => actor.id === filtres.actor) &&
                <option value={filtres.actor}>Compte sélectionné</option>}
              {shown?.actors.map(actor => <option key={actor.id} value={actor.id}>{actor.label}</option>)}
            </Select>
          </FilterField>
          <FilterField label="Type d'action" htmlFor="j-type">
            <Select id="j-type" value={filtres.action} onChange={(e) => changerFiltre('action', e.target.value)}>
              <option value="">Toutes les actions</option>
              {Object.entries(actionLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </Select>
          </FilterField>
          <FilterField label="Type d’élément" htmlFor="j-target">
            <Select id="j-target" value={filtres.target} onChange={(e) => changerFiltre('target', e.target.value)}>
              <option value="">Tous les éléments</option>
              {Object.entries(targetLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </Select>
          </FilterField>
          <FilterField label="Élément concerné" htmlFor="j-cible">
            <Input id="j-cible" type="search" maxLength={255} value={filtres.element}
              onChange={(e) => changerFiltre('element', e.target.value)} placeholder="Titre, nom, fichier…" />
          </FilterField>
          <FilterField label="Du" htmlFor="j-debut">
            <Input id="j-debut" type="date" value={filtres.from} onChange={(e) => changerFiltre('from', e.target.value)} />
          </FilterField>
          <FilterField label="Au" htmlFor="j-fin">
            <Input id="j-fin" type="date" value={filtres.before} onChange={(e) => changerFiltre('before', e.target.value)} />
          </FilterField>
          <PageSizeField id="j-taille" label="Entrées par page" value={limit} onChange={size => setParam('taille', size)} />
        </FilterBar>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-mist">
            <ScrollText aria-hidden="true" className="mr-1 inline h-5 w-5" />
            {shown && (filtreActif
              ? `${pluriel(shown.total)} correspondant aux filtres, sur ${shown.totals.tous}`
              : `${pluriel(shown.totals.tous)} au total`)}
          </p>
          {filtreActif && !datesInvalides && !error && (shown?.total ?? 0) > 0 && (
            <Button size="petit" variant="danger" disabled={element.pending} onClick={() => ouvrirGroupee('filtrees')}>
              <Trash2 aria-hidden="true" className="h-4 w-4" />
              Supprimer les {pluriel(shown!.total)} filtrées
            </Button>
          )}
        </div>

        {!datesInvalides && pagination('Pagination du journal, en haut', 'haut')}
        {datesInvalides ? <Alert kind="erreur" title="Période invalide">La date de début doit précéder ou égaler la date de fin.</Alert>
          : error ? <Alert kind="erreur" title="Journal indisponible">{error}</Alert>
          : !data ? <p role="status">Chargement du journal…</p>
          : data.entries.length === 0 ? (
          <div className="mt-6">
            <EmptyState
              icon={ScrollText}
              title="Aucune entrée trouvée"
              description={filtreActif ? 'Aucune entrée ne correspond aux filtres actuels.' : 'Le journal ne contient aucune entrée.'}
            />
          </div>
        ) : (
          <ol className="mt-6 flex flex-col gap-3">
            {data.entries.map((l) => (
                <li key={l.id} className="rounded-2xl border border-line bg-white p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={VARIANTS[l.target]}>{targetLabels[l.target]}</Badge>
                      <span className="font-bold">{actionLabels[l.action]}</span>
                    </div>
                    <span className="text-[0.875rem] text-mist">
                      <time dateTime={l.at}>{formatDateTime(l.at)}</time>
                    </span>
                  </div>
                  <p className="mt-1 text-[1.0625rem]">
                    Élément : <strong>{journalTarget(l)}</strong>
                  </p>
                  <p className="text-[0.9375rem] text-mist">
                    {journalActor(l)} — {l.description}
                  </p>
                  <div className="mt-2">
                    <Button size="petit" variant="danger" onClick={() => { setErreurSuppression(''); setASupprimer(l) }}>
                      <Trash2 aria-hidden="true" className="h-4 w-4" />
                      Supprimer cette entrée
                    </Button>
                  </div>
                </li>
            ))}
          </ol>
        )}
        {!datesInvalides && data && data.entries.length > 0 && pagination('Pagination du journal, en bas', 'bas')}
      </div>

      <ConfirmDialog
        open={!!aSupprimer}
        onClose={() => setASupprimer(null)}
        onConfirm={supprimer}
        busy={suppressionEnCours}
        title="Supprimer cette entrée du journal ?"
        confirmLabel="Supprimer l'entrée"
      >
        <p>
          L'entrée sera retirée du journal. Cette suppression sera elle-même inscrite au journal.
        </p>
        {erreurSuppression && <p role="alert" className="mt-3 text-brique">{erreurSuppression}</p>}
      </ConfirmDialog>

      <ConfirmDialog
        open={!!groupee}
        onClose={() => setGroupee(null)}
        onConfirm={supprimerGroupee}
        busy={suppressionEnCours}
        confirmDisabled={!groupee || motSaisi.trim() !== GROUPEES[groupee.type].mot}
        title={groupee ? GROUPEES[groupee.type].titre : ''}
        confirmLabel={groupee ? GROUPEES[groupee.type].bouton : ''}
      >
        {groupee && <form className="flex flex-col gap-4" onSubmit={event => { event.preventDefault(); void supprimerGroupee() }}>
          <p>
            {groupee.type === 'toutes'
              ? <>Toutes les entrées du journal seront supprimées, soit <strong>{pluriel(groupee.nombre)}</strong> actuellement, quels que soient les filtres.</>
              : <><strong>{pluriel(groupee.nombre)}</strong> correspondant aux filtres actuels {groupee.nombre > 1 ? 'seront supprimées' : 'sera supprimée'}, y compris celles des autres pages. Les autres entrées sont conservées.</>}
          </p>
          <p>
            <strong>Cette action est irréversible.</strong> Une seule nouvelle entrée retracera cette suppression
            (date, auteur et nombre d'entrées supprimées). Les comptes, articles, commentaires, médias et messages
            ne sont pas concernés.
          </p>
          <Field label={`Pour confirmer, saisissez ${GROUPEES[groupee.type].mot}`} htmlFor="j-confirmation" required>
            <Input id="j-confirmation" autoComplete="off" spellCheck={false} value={motSaisi}
              onChange={(e) => { setMotSaisi(e.target.value); setErreurSuppression('') }} />
          </Field>
          {erreurSuppression && <p role="alert" className="text-brique">{erreurSuppression}</p>}
        </form>}
      </ConfirmDialog>
    </>
  )
}
