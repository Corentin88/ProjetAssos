import { Link } from 'react-router-dom'
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import { PAGE_SIZES, pageRange, paginationItems, parsePageNumber } from '../../lib/pagination'
import type { PageInfo } from '../../lib/pagination'
import { Button, FilterField, Input, Select } from './form'

export function SkipLink({ cible }: { cible: string }) {
  return (
    <a
      href={`#${cible}`}
      className="skip-link"
      onClick={(event) => {
        // HashRouter utilise le fragment pour la route. Le focus est déplacé sans le modifier.
        event.preventDefault()
        const contenu = document.getElementById(cible)
        contenu?.focus({ preventScroll: true })
        contenu?.scrollIntoView({ block: 'start', behavior: 'instant' })
      }}
    >
      Aller au contenu principal
    </a>
  )
}

// ============================================================
// Pagination accessible avec état de page courante
// ============================================================
interface PaginationProps {
  page: number
  totalPages: number
  onPageChange: (page: number) => void
  label?: string
  compact?: boolean
  summary?: string
  directAccess?: boolean
  /** Identifiant posé sur le résumé : la pagination du bas y ramène l'utilisateur. */
  anchorId?: string
  /** Après un changement de page, revient à cet élément (pagination placée sous la liste). */
  returnTo?: string
}

/**
 * Ramène au début d'une liste après un changement de page depuis le bas. Le défilement est
 * immédiat (aucune animation, donc compatible avec la réduction des mouvements) et le focus
 * suit, pour que clavier et lecteur d'écran reprennent la lecture au début de la nouvelle page.
 */
export function revenirAuDebut(id: string) {
  const cible = document.getElementById(id)
  if (!cible) return
  cible.scrollIntoView({ block: 'start', behavior: 'instant' })
  cible.focus({ preventScroll: true })
}

export function Pagination({ page, totalPages, onPageChange, label = 'Pagination', compact = false, summary, directAccess, anchorId, returnTo }: PaginationProps) {
  const change = (destination: number) => {
    onPageChange(destination)
    if (returnTo) revenirAuDebut(returnTo)
  }
  const resume = <p id={anchorId} tabIndex={anchorId ? -1 : undefined} role="status"
    className="scroll-mt-28 text-center font-bold text-forest outline-none">{summary && `${summary} — `}Page {page} sur {totalPages}</p>
  if (totalPages <= 1) return <div className="mt-6">{resume}</div>

  const pages = paginationItems(page, totalPages, compact)

  const control = 'inline-flex min-h-[48px] min-w-[44px] items-center justify-center gap-1 rounded-xl border border-line bg-white font-bold text-forest hover:bg-leaf-pale disabled:cursor-not-allowed disabled:opacity-40'

  return (
    <nav aria-label={label} className={`flex flex-wrap items-center justify-center ${compact ? 'mt-4 gap-1' : 'mt-10 gap-2'}`}>
      <div className="basis-full">{resume}</div>
      {compact && <button type="button" className={control} disabled={page <= 1} aria-label="Première page" title="Première page"
        onClick={() => change(1)}><ChevronsLeft aria-hidden="true" className="size-5" /></button>}
      <button
        type="button"
        onClick={() => change(page - 1)}
        disabled={page <= 1}
        aria-label={compact ? 'Page précédente' : undefined}
        title={compact ? 'Page précédente' : undefined}
        className={`${control} ${compact ? '' : 'px-4'}`}
      >
        <ChevronLeft aria-hidden="true" className="h-5 w-5" />
        {!compact && 'Précédent'}
      </button>
      <ul className={`flex flex-wrap items-center justify-center ${compact ? 'gap-1' : 'gap-2'}`}>
        {pages.map((p, i) =>
          p === '…' ? (
            <li key={`dots-${i}`} className="px-1 text-mist" aria-hidden="true">
              …
            </li>
          ) : (
            <li key={p}>
              <button
                type="button"
                onClick={() => change(p)}
                aria-current={p === page ? 'page' : undefined}
                aria-label={`Page ${p}${p === page ? ' (page courante)' : ''}`}
                className={`inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-xl border px-3 font-bold ${
                  p === page
                    ? 'border-forest bg-forest text-white'
                    : 'border-line bg-white text-forest hover:bg-leaf-pale'
                }`}
              >
                {p}
              </button>
            </li>
          ),
        )}
      </ul>
      <button
        type="button"
        onClick={() => change(page + 1)}
        disabled={page >= totalPages}
        aria-label={compact ? 'Page suivante' : undefined}
        title={compact ? 'Page suivante' : undefined}
        className={`${control} ${compact ? '' : 'px-4'}`}
      >
        {!compact && 'Suivant'}
        <ChevronRight aria-hidden="true" className="h-5 w-5" />
      </button>
      {compact && <button type="button" className={control} disabled={page >= totalPages} aria-label="Dernière page" title="Dernière page"
        onClick={() => change(totalPages)}><ChevronsRight aria-hidden="true" className="size-5" /></button>}
      {directAccess && <PageJump page={page} totalPages={totalPages} onPageChange={change} />}
    </nav>
  )
}

/** Pagination d'une liste servie par l'API, avec la plage consultée (« Commentaires 21 à 40 sur 154 »). */
export function ListPagination({ info, count, noun, label, onPageChange, anchorId, returnTo }: {
  info?: PageInfo
  count: number
  noun: string
  label: string
  onPageChange: (page: number) => void
  anchorId?: string
  returnTo?: string
}) {
  if (!info?.total) return null
  const { first, last } = pageRange(info, count)
  return <Pagination compact directAccess label={label} page={info.page} totalPages={info.pages}
    summary={`${noun} ${first} à ${last} sur ${info.total}`} anchorId={anchorId} returnTo={returnTo}
    onPageChange={number => { if (number !== info.page) onPageChange(number) }} />
}

/** Choix du nombre de résultats par page, commun aux listes de l'administration. */
export function PageSizeField({ id, label, value, onChange }: {
  id: string
  label: string
  value: number
  onChange: (size: string) => void
}) {
  return <FilterField label={label} htmlFor={id}>
    <Select id={id} value={value} onChange={event => onChange(event.target.value)}>
      {PAGE_SIZES.map(size => <option key={size} value={size}>{size}</option>)}
    </Select>
  </FilterField>
}

function PageJump({ page, totalPages, onPageChange }: Pick<PaginationProps, 'page' | 'totalPages' | 'onPageChange'>) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState(String(page))
  const [invalid, setInvalid] = useState(false)

  useEffect(() => {
    setValue(String(page))
    setInvalid(false)
  }, [page])

  return <form className="mt-1 flex basis-full flex-wrap items-center justify-center gap-2" noValidate onSubmit={event => {
    event.preventDefault()
    // Le sélecteur peut être ouvert depuis un formulaire via un portail React.
    event.stopPropagation()
    const destination = parsePageNumber(value, totalPages)
    if (destination === null) {
      setInvalid(true)
      input.current?.focus()
      return
    }
    setValue(String(destination))
    if (destination !== page) onPageChange(destination)
  }}>
    <label htmlFor={id} className="text-sm font-bold">Numéro de page</label>
    <Input ref={input} id={id} type="number" inputMode="numeric" min={1} max={totalPages} step={1}
      value={value} invalid={invalid} describedBy={invalid ? `${id}-error` : undefined}
      className="w-20! px-2! py-1!" onChange={event => { setValue(event.target.value); setInvalid(false) }} />
    <Button size="petit" variant="secondaire" type="submit">Aller</Button>
    {invalid && <p id={`${id}-error`} role="alert" className="basis-full text-center text-sm text-brique">
      Saisissez un numéro de page entier entre 1 et {totalPages}.
    </p>}
  </form>
}

// ============================================================
// Onglets accessibles (pattern WAI-ARIA : flèches de navigation)
// ============================================================
interface TabsProps {
  tabs: { id: string; label: ReactNode }[]
  activeId: string
  onChange: (id: string) => void
  label: string
}

export function Tabs({ tabs, activeId, onChange, label }: TabsProps) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  useEffect(() => {
    refs.current = refs.current.slice(0, tabs.length)
  }, [tabs.length])

  const onKeyDown = (e: React.KeyboardEvent, index: number) => {
    let next: number | null = null
    if (e.key === 'ArrowRight') next = (index + 1) % tabs.length
    if (e.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length
    if (e.key === 'Home') next = 0
    if (e.key === 'End') next = tabs.length - 1
    if (next !== null) {
      e.preventDefault()
      onChange(tabs[next].id)
      refs.current[next]?.focus()
    }
  }

  return (
    <div role="tablist" aria-label={label} className="flex flex-wrap gap-2">
      {tabs.map((t, i) => (
        <button
          key={t.id}
          ref={(el) => {
            refs.current[i] = el
          }}
          role="tab"
          id={`tab-${t.id}`}
          aria-selected={t.id === activeId}
          aria-controls={`panel-${t.id}`}
          tabIndex={t.id === activeId ? 0 : -1}
          onClick={() => onChange(t.id)}
          onKeyDown={(e) => onKeyDown(e, i)}
          className={`inline-flex min-h-[48px] items-center gap-2 rounded-xl px-5 font-bold transition-colors ${
            t.id === activeId ? 'bg-forest text-white' : 'bg-white text-forest border border-line hover:bg-leaf-pale'
          }`}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}

export function TabPanel({
  panelId,
  activeId,
  children,
}: {
  panelId: string
  activeId: string
  children: ReactNode
}) {
  if (panelId !== activeId) return null
  return (
    <div role="tabpanel" id={`panel-${panelId}`} aria-labelledby={`tab-${panelId}`} tabIndex={0}>
      {children}
    </div>
  )
}

// ============================================================
// Fil d'Ariane
// ============================================================
export function Breadcrumb({ items }: { items: { label: string; to?: string }[] }) {
  return (
    <nav aria-label="Fil d'Ariane" className="text-[0.9375rem]">
      <ol className="flex flex-wrap items-center gap-1 text-mist">
        {items.map((item, i) => (
          <li key={i} className="flex items-center gap-1">
            {i > 0 ? <span aria-hidden="true">›</span> : null}
            {item.to ? (
              <Link to={item.to} className="rounded-md underline decoration-line underline-offset-4 hover:text-forest">
                {item.label}
              </Link>
            ) : (
              <span aria-current="page" className="font-bold text-bark">
                {item.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  )
}
