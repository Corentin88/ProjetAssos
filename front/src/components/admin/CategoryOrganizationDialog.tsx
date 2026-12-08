import { useLayoutEffect, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react'
import type { Category, CategoryNavigationGroup } from '../../types'
import { ApiError, authErrorMessage } from '../../lib/auth'
import { loadContent, saveCategoryOrganization } from '../../lib/content'
import { categoryArrangement, categoryGroupLabels, categoryGroups, moveCategory } from '../../lib/categoryOrganization'
import { CategoryVisualMark } from '../content/CategoryVisualMark'
import { Alert } from '../ui/feedback'
import { Button, Select } from '../ui/form'
import { Modal } from '../ui/overlay'

export function CategoryOrganizationDialog({ categories, revision, onClose, onSaved }: {
  categories: Category[]
  revision: string
  onClose: () => void
  onSaved: () => void
}) {
  const [snapshot, setSnapshot] = useState({ categories, revision })
  const [arrangement, setArrangement] = useState(() => categoryArrangement(categories))
  const [busy, setBusy] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [error, setError] = useState('')
  const [announcement, setAnnouncement] = useState('')
  const action = useRef(false)
  const dragging = useRef<{ id: string; group: CategoryNavigationGroup } | null>(null)
  const focusAfterMove = useRef<string>()
  const byId = new Map(snapshot.categories.map(category => [category.id, category]))

  useLayoutEffect(() => {
    if (!focusAfterMove.current) return
    document.getElementById(`move-category-${focusAfterMove.current}`)?.focus()
    focusAfterMove.current = undefined
  }, [arrangement])

  function move(id: string, from: CategoryNavigationGroup, to: CategoryNavigationGroup, position?: number) {
    setArrangement(current => moveCategory(current, id, from, to, position))
    setAnnouncement(`${byId.get(id)?.nom} · ${categoryGroupLabels[to]} · position ${(position ?? arrangement[to].length) + 1}`)
  }

  function acceptDrop(event: DragEvent) {
    if (busy || !dragging.current) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
  }

  function drop(event: DragEvent, to: CategoryNavigationGroup, before?: string) {
    const item = dragging.current
    if (busy || !item) return
    event.preventDefault()
    event.stopPropagation()
    dragging.current = null
    if (item.id === before) return
    const target = arrangement[to].filter(id => id !== item.id)
    move(item.id, item.group, to, before ? target.indexOf(before) : target.length)
  }

  async function save() {
    if (action.current || conflict) return
    action.current = true
    setBusy(true)
    setError('')
    try {
      await saveCategoryOrganization(arrangement, snapshot.revision)
      onSaved()
    } catch (reason) {
      const stale = reason instanceof ApiError && reason.status === 409
      setConflict(stale)
      setError(stale ? 'Un autre changement a été enregistré. Actualisez pour reprendre votre brouillon sur la version actuelle.' : authErrorMessage(reason))
    } finally {
      action.current = false
      setBusy(false)
    }
  }

  async function refresh() {
    if (action.current) return
    action.current = true
    setBusy(true)
    try {
      const refreshed = await loadContent('admin')
      if (!refreshed?.categoryOrganizationRevision) {
        setError('Actualisation indisponible. Réessayez pour conserver votre brouillon.')
        return
      }
      const latest = refreshed.categories
      const existing = new Set(latest.map(category => category.id))
      const drafted = new Set(Object.values(arrangement).flat())
      const added = categoryArrangement(latest.filter(category => !drafted.has(category.id)))
      setArrangement({
        SECTIONS: [...arrangement.SECTIONS.filter(id => existing.has(id)), ...added.SECTIONS],
        ARCHIVES: [...arrangement.ARCHIVES.filter(id => existing.has(id)), ...added.ARCHIVES],
        INDEPENDENT: [...arrangement.INDEPENDENT.filter(id => existing.has(id)), ...added.INDEPENDENT],
      })
      setSnapshot({ categories: latest, revision: refreshed.categoryOrganizationRevision })
      setConflict(false)
      setError('')
      setAnnouncement('Brouillon actualisé. Vérifiez le classement avant de l’enregistrer.')
    } finally {
      action.current = false
      setBusy(false)
    }
  }

  return <Modal open size="wide" title="Organiser les catégories" onClose={onClose} preventClose={busy}
    footer={<>
      <Button variant="blanc" onClick={onClose} disabled={busy}>Annuler</Button>
      <Button onClick={() => void save()} disabled={busy || conflict}>Enregistrer l’organisation</Button>
    </>}>
    <div className="scrollzone min-h-0 flex-1 overflow-y-auto p-1" aria-busy={busy}>
      {error && <Alert kind="erreur" title="Organisation non enregistrée">
        <p>{error}</p>
        {conflict && <Button variant="secondaire" size="petit" className="mt-2" onClick={() => void refresh()} disabled={busy}>
          Actualiser et reprendre le brouillon
        </Button>}
      </Alert>}
      <p className="sr-only" role="status">{announcement}</p>
      <div className="grid gap-3 md:grid-cols-3">
        {categoryGroups.map(group => (
          <section key={group} aria-labelledby={`organization-${group}`}
            className="min-w-0 rounded-xl border border-line bg-sand p-3" onDragOver={acceptDrop} onDrop={event => drop(event, group)}>
            <h3 id={`organization-${group}`} className="font-bold text-forest">{categoryGroupLabels[group]}</h3>
            <Button size="petit" variant="secondaire" className="my-2"
              aria-label={`Rétablir l’ordre alphabétique dans ${categoryGroupLabels[group]}`}
              disabled={busy || arrangement[group].length < 2}
              onClick={() => {
                const ordered = [...arrangement[group]].sort((a, b) => byId.get(a)!.nom.localeCompare(byId.get(b)!.nom, 'fr'))
                setArrangement(current => ({ ...current, [group]: ordered }))
                setAnnouncement(`Ordre alphabétique rétabli dans ${categoryGroupLabels[group]}.`)
              }}>
              Ordre alphabétique
            </Button>
            {arrangement[group].length === 0 && <p className="text-sm text-mist">Aucune catégorie dans cet emplacement.</p>}
            <ol className="space-y-2 pb-3">
              {arrangement[group].map((id, index) => {
                const category = byId.get(id)!
                return <li key={id} onDrop={event => drop(event, group, id)}
                  className="min-w-0 rounded-lg border border-line bg-white p-2">
                  <div className="flex items-start gap-2 font-bold">
                    <span draggable={!busy} aria-hidden="true" className="cursor-grab touch-none text-mist"
                      onDragStart={event => {
                        dragging.current = { id, group }
                        event.dataTransfer.effectAllowed = 'move'
                        event.dataTransfer.setData('text/plain', category.nom)
                      }}
                      onDragEnd={() => { dragging.current = null }}>
                      <GripVertical className="size-5" />
                    </span>
                    <CategoryVisualMark visual={category.visual} />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{category.nom}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1">
                    <button type="button" className="grid size-11 place-items-center rounded-lg border border-line text-forest hover:bg-leaf-pale aria-disabled:opacity-50"
                      aria-label={`Monter ${category.nom}`} aria-disabled={busy || index === 0}
                      onClick={() => { if (!busy && index > 0) move(id, group, group, index - 1) }}>
                      <ArrowUp className="size-4" aria-hidden="true" />
                    </button>
                    <button type="button" className="grid size-11 place-items-center rounded-lg border border-line text-forest hover:bg-leaf-pale aria-disabled:opacity-50"
                      aria-label={`Descendre ${category.nom}`} aria-disabled={busy || index === arrangement[group].length - 1}
                      onClick={() => { if (!busy && index < arrangement[group].length - 1) move(id, group, group, index + 1) }}>
                      <ArrowDown className="size-4" aria-hidden="true" />
                    </button>
                    <Select id={`move-category-${id}`} aria-label={`Emplacement de ${category.nom}`}
                      className="min-w-0 flex-1 basis-36" value={group} disabled={busy}
                      onChange={event => {
                        focusAfterMove.current = id
                        move(id, group, event.target.value as CategoryNavigationGroup)
                      }}>
                      {categoryGroups.map(option => <option key={option} value={option}>
                        {option === 'INDEPENDENT' ? 'Indépendante' : categoryGroupLabels[option]}
                      </option>)}
                    </Select>
                  </div>
                </li>
              })}
            </ol>
          </section>
        ))}
      </div>
    </div>
  </Modal>
}
