import { useEffect, useId, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { Link } from 'react-router-dom'
import type { To } from 'react-router-dom'
import type { Category } from '../../types'
import { CategoryVisualMark } from './CategoryVisualMark'

/**
 * Badge « +N » des catégories supplémentaires d'une carte d'article (motif de divulgation).
 * Ouverture au survol à la souris, au clic ou au toucher, et au clavier (Entrée, Espace) ; fermeture par
 * Échap (le focus revient au badge), par un clic à l'extérieur ou en quittant le composant au clavier.
 * Le badge est un bouton distinct du lien de l'article, placé au-dessus de lui : il n'ouvre jamais l'article.
 */
export function CategoryOverflow({ categories, link }: { categories: Category[]; link: (category: Category) => To }) {
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  // `pinned` : ouvert par un clic, un toucher ou le clavier ; le survol seul se referme en quittant le badge.
  const [state, setState] = useState<{ open: boolean; pinned: boolean }>({ open: false, pinned: false })
  const count = categories.length

  useEffect(() => {
    if (!state.open) return
    function dismiss(event: globalThis.PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setState({ open: false, pinned: false })
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [state.open])

  const hover = (open: boolean) => (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') return
    setState(current => current.pinned ? current : { open, pinned: false })
  }

  return <div ref={root} className="pointer-events-auto relative shrink-0"
    onPointerEnter={hover(true)} onPointerLeave={hover(false)}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setState({ open: false, pinned: false }) }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !state.open) return
      event.preventDefault()
      event.stopPropagation()
      setState({ open: false, pinned: false })
      trigger.current?.focus()
    }}>
    <button ref={trigger} type="button" aria-expanded={state.open} aria-controls={`${id}-liste`}
      onClick={() => setState(current => current.open && current.pinned ? { open: false, pinned: false } : { open: true, pinned: true })}
      className="carte-article-badge inline-flex min-h-8 min-w-8 items-center justify-center rounded-full bg-white px-2.5 text-sm font-bold text-forest shadow-sm hover:bg-leaf-pale">
      <span aria-hidden="true">+{count}</span>
      <span className="sr-only">{count === 1 ? 'Une autre catégorie' : `${count} autres catégories`}</span>
    </button>
    <div id={`${id}-liste`} hidden={!state.open}
      className="absolute left-0 top-full mt-1 max-h-28 w-max max-w-56 overflow-y-auto rounded-xl border border-line bg-white p-1 shadow-lg">
      <ul aria-label="Autres catégories de l’article" className="grid">
        {categories.map(category => <li key={category.id} className="min-w-0">
          <Link to={link(category)}
            className="flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-sm font-bold text-forest hover:bg-leaf-pale hover:underline">
            <CategoryVisualMark visual={category.visual} size="h-4 w-4" publicOnly />
            <span className="[overflow-wrap:anywhere]">{category.nom}</span>
            <span className="sr-only"> — filtrer les actualités par cette catégorie</span>
          </Link>
        </li>)}
      </ul>
    </div>
  </div>
}
