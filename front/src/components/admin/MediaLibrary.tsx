import { useEffect, useId, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Check, ChevronLeft, ChevronRight, FileText, Folder, Route, SlidersHorizontal } from 'lucide-react'
import type { LibraryItem, MediaFolder } from '../../types'
import { useResource } from '../../lib/community'
import { useDb } from '../../lib/contentStore'
import { formatTaille } from '../../lib/format'
import { ContentImage } from '../content/ContentImage'
import { Alert, EmptyState } from '../ui/feedback'
import { Button, Field, FilterBar, FilterField, Input, Select } from '../ui/form'
import { Pagination } from '../ui/nav'
import { DocumentIcon, documentPreviewLabel } from '../content/DocumentActions'

type MediaPage = { total: number; pageSize: number; items: LibraryItem[]; pdfMaxBytes?: number }
export type LibraryType = LibraryItem['type'] | 'VISUAL'

const root = 'unfiled'
const initialFilters = { folder: '', type: '', sort: 'date', page: 1, category: '', tag: '' }

/**
 * État de consultation de la médiathèque.
 * explorer : navigation de dossier en dossier depuis la racine, comme un explorateur de fichiers
 * (sélecteur des blocs) ; une recherche porte alors sur toute la médiathèque.
 * exclude : média absent des résultats (image en cours de remplacement), filtré par le serveur.
 */
export function useMediaLibrary(type?: LibraryType, explorer = false, exclude?: string) {
  const [filters, setFilters] = useState({ ...initialFilters, folder: explorer ? root : '' })
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const { folder, page, sort, category, tag, type: typeFilter } = filters
  const effectiveType = type ?? typeFilter
  useEffect(() => {
    const nextQuery = search.trim()
    if (nextQuery === query) return
    const timer = window.setTimeout(() => {
      setQuery(nextQuery)
      setFilters(current => current.page === 1 ? current : { ...current, page: 1 })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [query, search])
  const params = new URLSearchParams({ sort })
  if (query) params.set('q', query)
  if (folder && !(explorer && query)) params.set('folder', folder)
  if (effectiveType) params.set('type', effectiveType)
  if (category) params.set('category', category)
  if (tag) params.set('tag', tag)
  if (exclude) params.set('exclude', exclude)
  const criteria = params.toString()
  params.set('page', String(page))
  const results = useResource<MediaPage>(`/admin/content/media?${params}`, true)
  const folders = useResource<MediaFolder[]>('/admin/content/media-folders', true)
  const byId = useMemo(() => new Map(folders.data?.map(item => [item.id, item])), [folders.data])
  const current = byId.get(folder)
  function setFolder(value: string) {
    setFilters(filters => ({ ...filters, folder: value || (explorer ? root : ''), page: 1 }))
  }
  const [previousPages, setPreviousPages] = useState<{ criteria: string; count: number }>()
  const loadedPages = results.data && Math.max(1, Math.ceil(results.data.total / results.data.pageSize))
  // Garder les contrôles montés pendant un changement de page, pour conserver le focus clavier.
  const pages = loadedPages ?? (previousPages?.criteria === criteria ? previousPages.count : 1)
  useEffect(() => {
    if (loadedPages === undefined) return
    setPreviousPages({ criteria, count: loadedPages })
    if (page > loadedPages) setFilters(filters => ({ ...filters, page: loadedPages }))
  }, [criteria, loadedPages, page])
  return {
    results, folders, byId, current, folder, setFolder, search, setSearch, searching: Boolean(query),
    effectiveType, fixedType: type, explorer, sort, page: Math.min(page, pages), pages, category, tag,
    setCategory: (category: string) => setFilters(filters => ({ ...filters, category, page: 1 })),
    setTag: (tag: string) => setFilters(filters => ({ ...filters, tag, page: 1 })),
    setType: (value: string) => setFilters(filters => ({ ...filters, type: value, page: 1 })),
    setSort: (value: string) => setFilters(filters => ({ ...filters, sort: value, page: 1 })),
    setPage: (value: number) => setFilters(filters => ({ ...filters, page: value })),
    reset() { setSearch(''); setQuery(''); setFilters(initialFilters) },
    /** Réinitialise les filtres secondaires sans quitter le dossier ouvert. */
    resetFilters: () => setFilters(filters => ({ ...filters, sort: 'date', category: '', tag: '', page: 1 })),
  }
}

type Library = ReturnType<typeof useMediaLibrary>

export function folderPath(byId: Map<string, MediaFolder>, id: string) {
  const path: MediaFolder[] = []
  const visited = new Set<string>()
  let folder = byId.get(id)
  while (folder && !visited.has(folder.id)) {
    path.push(folder)
    visited.add(folder.id)
    folder = folder.parentId ? byId.get(folder.parentId) : undefined
  }
  return path.reverse()
}

export function FolderOptions({ library }: { library: Pick<Library, 'byId'> }) {
  const { byId } = library
  const folders = useMemo(() => [...byId.values()].map(folder => ({
    id: folder.id, label: folderPath(byId, folder.id).map(item => item.name).join(' / '),
  })).sort((a, b) => a.label.localeCompare(b.label, 'fr')), [byId])
  return <>{folders.map(folder => <option key={folder.id} value={folder.id}>{folder.label}</option>)}</>
}

/**
 * Fil d'Ariane et sous-dossiers du dossier ouvert. `action` (création d'un dossier) suit le dernier dossier,
 * et reste affichée lorsque le dossier ouvert n'en contient aucun.
 */
function FolderNavigation({ library, always, action }: { library: Library; always?: boolean; action?: ReactNode }) {
  const { current, folders, setFolder } = library
  const children = folders.data?.filter(item => item.parentId === (current?.id ?? null))
  const path = current ? folderPath(library.byId, current.id) : []
  return <>
    {folders.error && <Alert kind="erreur" title="Dossiers indisponibles">
      <p>{folders.error}</p><Button variant="secondaire" onClick={() => void folders.refresh()}>Réessayer</Button>
    </Alert>}
    {(current || always) && <nav aria-label="Fil d’Ariane des dossiers" className="flex flex-wrap items-center gap-2 text-sm">
      {current && <Button variant="secondaire" size="petit" onClick={() => setFolder(current.parentId ?? '')}>
        <ChevronLeft aria-hidden="true" className="h-4 w-4" /> Dossier parent
      </Button>}
      {current ? <button type="button" className="font-bold text-forest underline" onClick={() => setFolder('')}>Racine</button>
        : <span aria-current="location" className="font-bold">Racine</span>}
      {path.map(item => <span key={item.id} className="flex min-w-0 items-center gap-2">
        <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0" />
        {item.id === current?.id
          ? <span aria-current="location" className="[overflow-wrap:anywhere]">{item.name}</span>
          : <button type="button" className="font-bold text-forest underline [overflow-wrap:anywhere]" onClick={() => setFolder(item.id)}>{item.name}</button>}
      </span>)}
    </nav>}
    {!children?.length && action && <div className="flex flex-wrap gap-2">{action}</div>}
    {!!children?.length && <ul aria-label="Dossiers" className="flex flex-wrap gap-2">
      {children.map(item => <li key={item.id} className="max-w-full">
        <button type="button" className="flex min-h-11 max-w-full items-center gap-2 rounded-xl border border-line bg-white px-3 py-2 text-left font-bold text-forest hover:border-forest"
          onClick={() => setFolder(item.id)}>
          <Folder aria-hidden="true" className="h-5 w-5 shrink-0" /><span className="[overflow-wrap:anywhere]">{item.name}</span>
        </button>
      </li>)}
      {action && <li className="max-w-full">{action}</li>}
    </ul>}
  </>
}

function MediaPagination({ library }: { library: Library }) {
  if (library.pages <= 1 || library.results.error) return null
  return <Pagination compact directAccess label="Pagination des médias"
    page={library.page} totalPages={library.pages} onPageChange={library.setPage} />
}

function MediaIcon({ item, className }: { item: LibraryItem; className: string }) {
  return item.type === 'DOCUMENT' ? <DocumentIcon extension={item.extension} className={className} />
    : item.type === 'PDF' ? <FileText aria-hidden="true" className={className} /> : <Route aria-hidden="true" className={className} />
}

function mediaDetails(item: LibraryItem) {
  return item.type === 'IMAGE' ? `${item.format} · ${formatTaille(item.tailleKo)}`
    : item.type === 'DOCUMENT' ? `${item.extension.toUpperCase()} · ${formatTaille(item.tailleKo)}`
      : `${item.type} · ${formatTaille(item.tailleKo)}`
}

type SelectionProps = {
  library: Library
  activeId?: string
  selected?: Set<string>
  onOpen: (item: LibraryItem) => void
  itemDisabled?: (item: LibraryItem) => boolean
}

const searchLabels: Record<string, string> = {
  IMAGE: 'Rechercher une image…', VISUAL: 'Rechercher une image ou un PDF…', PDF: 'Rechercher un PDF…',
  DOCUMENT: 'Rechercher un document…', GPX: 'Rechercher un GPX…',
}

/**
 * Médiathèque des sélecteurs de blocs : recherche, filtres secondaires repliés, navigation par dossiers
 * et zone de résultats qui seule défile. Les images restent en grille de miniatures ; PDF, documents et
 * GPX s'affichent en liste, avec leur nom complet.
 */
function PickerLibrary({ library, activeId, selected, onOpen, itemDisabled }: SelectionProps) {
  const id = useId()
  const { categories, tags } = useDb()
  const [showFilters, setShowFilters] = useState(false)
  const { results } = library
  const activeFilters = [library.category, library.tag, library.sort !== 'date'].filter(Boolean).length
  const grid = library.fixedType === 'IMAGE' || library.fixedType === 'VISUAL'
  const isSelected = (item: LibraryItem) => item.id === activeId || Boolean(selected?.has(item.id))
  const hasFolders = Boolean(library.folders.data?.some(item => item.parentId === (library.current?.id ?? null)))

  return <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
    <div className="flex flex-wrap items-center gap-2">
      <Input type="search" maxLength={255} className="min-w-0 flex-1 basis-56" aria-label={searchLabels[library.fixedType ?? ''] ?? 'Rechercher…'}
        placeholder={searchLabels[library.fixedType ?? ''] ?? 'Rechercher…'} value={library.search} onChange={event => library.setSearch(event.target.value)} />
      <Button variant="secondaire" aria-expanded={showFilters} aria-controls={`${id}-filters`} onClick={() => setShowFilters(open => !open)}>
        <SlidersHorizontal aria-hidden="true" className="size-4" /> Filtres
        {activeFilters > 0 && <span className="rounded-full bg-forest px-2 text-sm text-white">
          {activeFilters}<span className="sr-only"> actif{activeFilters > 1 ? 's' : ''}</span>
        </span>}
      </Button>
    </div>
    {showFilters && <div id={`${id}-filters`} className="grid items-end gap-3 rounded-xl border border-line p-3 sm:grid-cols-2 lg:grid-cols-[repeat(3,minmax(0,1fr))_auto]">
      {categories.length > 0 && <Field showOptional={false} label="Catégorie" htmlFor={`${id}-category`}>
        <Select id={`${id}-category`} value={library.category} onChange={event => library.setCategory(event.target.value)}>
          <option value="">Toutes les catégories</option>
          {categories.map(item => <option key={item.id} value={item.id}>{item.nom}</option>)}
        </Select>
      </Field>}
      {tags.length > 0 && <Field showOptional={false} label="Tag" htmlFor={`${id}-tag`}>
        <Select id={`${id}-tag`} value={library.tag} onChange={event => library.setTag(event.target.value)}>
          <option value="">Tous les tags</option>
          {tags.map(item => <option key={item.id} value={item.id}>{item.nom}</option>)}
        </Select>
      </Field>}
      <Field showOptional={false} label="Trier par" htmlFor={`${id}-tri`}>
        <Select id={`${id}-tri`} value={library.sort} onChange={event => library.setSort(event.target.value)}>
          <option value="date">Date (récents)</option><option value="name">Nom (A–Z)</option><option value="size">Taille (décroissante)</option>
        </Select>
      </Field>
      <Button variant="fantome" disabled={!activeFilters} onClick={library.resetFilters}>Réinitialiser</Button>
    </div>}

    {/* Seule cette zone défile : la recherche et le pied de la fenêtre restent visibles. */}
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain pr-1">
      {library.searching ? <p className="text-sm text-mist">Recherche dans toute la médiathèque.</p>
        : <FolderNavigation library={library} always />}
      {results.error ? <Alert kind="erreur" title="Médiathèque indisponible">
        <p>{results.error}</p><Button variant="secondaire" onClick={() => void results.refresh()}>Réessayer</Button>
      </Alert> : !results.data ? <p role="status">Chargement des médias…</p> : <>
        <p role="status" className="text-sm text-mist">{results.data.total} média{results.data.total > 1 ? 's' : ''}</p>
        {!results.data.items.length ? library.searching || activeFilters
          ? <EmptyState title="Aucun résultat" description="Modifiez la recherche ou les filtres." />
          : !hasFolders && <EmptyState title="Ce dossier est vide" description="Ouvrez un autre dossier ou importez un fichier." />
          : <ul aria-label="Médias" className={grid ? 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,9.5rem),1fr))] gap-3' : 'grid gap-2'}>
            {results.data.items.map(item => {
              const chosen = isSelected(item)
              return <li key={item.id} className="min-w-0">
                <button type="button" aria-pressed={chosen} disabled={itemDisabled?.(item)} onClick={() => onOpen(item)}
                  className={`relative w-full rounded-xl border bg-white p-2 text-left hover:border-forest disabled:opacity-60 ${chosen ? 'border-forest ring-2 ring-forest' : 'border-line'} ${grid ? '' : 'flex min-h-14 items-center gap-3'}`}>
                  {grid ? <div className="grid aspect-[4/3] place-items-center overflow-hidden rounded-lg bg-sand">
                    {item.type === 'IMAGE' ? <ContentImage src={item.thumbnail} loading="lazy" alt="" className="h-full w-full min-h-0 object-contain" />
                      : <MediaIcon item={item} className="size-10 text-forest" />}
                  </div> : <MediaIcon item={item} className="size-7 shrink-0 text-forest" />}
                  <span className={`grid min-w-0 gap-0.5 ${grid ? 'mt-2' : 'flex-1'}`}>
                    <span className="font-bold [overflow-wrap:anywhere]">{item.nom}</span>
                    <span className="text-sm text-mist">{mediaDetails(item)}</span>
                    {item.type === 'DOCUMENT' && (item.blocked || item.previewStatus !== 'READY') && <span className="text-sm text-mist">
                      {item.blocked ? 'Document bloqué' : documentPreviewLabel[item.previewStatus]}
                    </span>}
                  </span>
                  {chosen && <span className={`grid size-7 shrink-0 place-items-center rounded-full bg-forest text-white ${grid ? 'absolute right-3 top-3' : ''}`}>
                    <Check aria-hidden="true" className="size-4" />
                  </span>}
                </button>
              </li>
            })}
          </ul>}
      </>}
      <MediaPagination library={library} />
    </div>
  </div>
}

export function MediaLibrary({ library, activeId, selected, onOpen, onToggle, itemDisabled, folderAction, variant = 'admin' }: SelectionProps & {
  onToggle?: (id: string) => void
  /** Action affichée après les dossiers (page d'administration : création d'un dossier). */
  folderAction?: ReactNode
  /** picker : présentation allégée des sélecteurs de blocs ; admin : page complète de la médiathèque. */
  variant?: 'admin' | 'picker'
}) {
  const id = useId()
  const { categories, tags } = useDb()
  if (variant === 'picker')
    return <PickerLibrary library={library} activeId={activeId} selected={selected} onOpen={onOpen} itemDisabled={itemDisabled} />
  const { folder, results, setFolder } = library
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <FilterBar label="Filtrer les médias">
        <FilterField label="Rechercher" htmlFor={`${id}-search`}>
          <Input id={`${id}-search`} type="search" maxLength={255} placeholder="Nom, texte ou classement"
            value={library.search} onChange={event => library.setSearch(event.target.value)} />
        </FilterField>
        {!library.fixedType && <FilterField label="Type de média" htmlFor={`${id}-type`}>
          <Select id={`${id}-type`} value={library.effectiveType} onChange={event => library.setType(event.target.value)}>
            <option value="">Tous les types</option><option value="IMAGE">Images</option><option value="PDF">PDF</option><option value="GPX">GPX</option><option value="DOCUMENT">Documents</option>
          </Select>
        </FilterField>}
        <FilterField label="Dossier" htmlFor={`${id}-dossier`}>
          <Select id={`${id}-dossier`} value={folder} onChange={event => setFolder(event.target.value)}>
            <option value="">Tous les médias</option><option value={root}>Non classés</option>
            <FolderOptions library={library} />
          </Select>
        </FilterField>
        {categories.length > 0 && <FilterField label="Catégorie" htmlFor={`${id}-category`}>
          <Select id={`${id}-category`} value={library.category} onChange={event => library.setCategory(event.target.value)}>
            <option value="">Toutes les catégories</option>
            {categories.map(item => <option key={item.id} value={item.id}>{item.nom}</option>)}
          </Select>
        </FilterField>}
        {tags.length > 0 && <FilterField label="Tag" htmlFor={`${id}-tag`}>
          <Select id={`${id}-tag`} value={library.tag} onChange={event => library.setTag(event.target.value)}>
            <option value="">Tous les tags</option>
            {tags.map(item => <option key={item.id} value={item.id}>{item.nom}</option>)}
          </Select>
        </FilterField>}
        <FilterField label="Trier par" htmlFor={`${id}-tri`}>
          <Select id={`${id}-tri`} value={library.sort} onChange={event => library.setSort(event.target.value)}>
            <option value="date">Date (récents)</option><option value="name">Nom (A–Z)</option><option value="size">Taille (décroissante)</option>
          </Select>
        </FilterField>
        {/* Le bouton occupe la ligne des champs, sous une étiquette vide, pour rester aligné. */}
        <div className="row-span-2 grid grid-rows-subgrid gap-2">
          <span aria-hidden="true" />
          <Button variant="secondaire" onClick={library.reset}>Réinitialiser</Button>
        </div>
      </FilterBar>

      <FolderNavigation library={library} action={folderAction} />

      {results.error ? <Alert kind="erreur" title="Médiathèque indisponible">
        <p>{results.error}</p><Button variant="secondaire" onClick={() => void results.refresh()}>Réessayer</Button>
      </Alert> : !results.data ? <p role="status">Chargement des médias…</p> : <>
        <p role="status" className="text-sm text-mist">{results.data.total} média{results.data.total > 1 ? 's' : ''}</p>
        {results.data.items.length ? <ul aria-label="Médias" className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,10rem),1fr))] gap-3">
          {results.data.items.map(item => <li key={item.id} className="relative min-w-0">
            <button type="button" aria-pressed={item.id === activeId || (!onToggle && Boolean(selected?.has(item.id)))}
              disabled={itemDisabled?.(item)} title={item.nom} onClick={() => onOpen(item)}
              className={`w-full overflow-hidden rounded-xl border bg-white p-2 text-left hover:border-forest disabled:opacity-60 ${item.id === activeId || selected?.has(item.id) ? 'border-forest ring-2 ring-forest' : 'border-line'}`}>
              <div className="grid aspect-[4/3] place-items-center overflow-hidden rounded-lg bg-sand">
                {item.type === 'IMAGE'
                  ? <ContentImage src={item.thumbnail} loading="lazy" alt="" className="h-full w-full min-h-0 object-contain" />
                  : <MediaIcon item={item} className="size-10 text-forest" />}
              </div>
              <span className="mt-2 block truncate font-bold">{item.nom}</span>
              <span className="text-sm text-mist">{item.type === 'IMAGE' ? `Image · ${item.format}`
                : item.type === 'DOCUMENT' ? `${item.extension.toUpperCase()} · ${formatTaille(item.tailleKo)}`
                  : item.type === 'PDF' ? `PDF · ${formatTaille(item.tailleKo)}` : 'Parcours GPX'}</span>
              {item.type === 'DOCUMENT' && <span className="block text-sm text-mist">{item.blocked ? 'Document bloqué' : documentPreviewLabel[item.previewStatus]}</span>}
            </button>
            {onToggle && <input type="checkbox" checked={Boolean(selected?.has(item.id))}
              disabled={selected?.size === 1000 && !selected.has(item.id)}
              aria-label={`Sélectionner ${item.nom}`} onChange={() => onToggle(item.id)}
              className="absolute left-3 top-3 h-6 w-6 rounded border-line accent-forest" />}
          </li>)}
        </ul> : <EmptyState title="Aucun média trouvé" description="Modifiez vos filtres ou ouvrez un autre dossier." />}
      </>}
      <MediaPagination library={library} />
    </div>
  )
}
