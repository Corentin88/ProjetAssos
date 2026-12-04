import { Check, ChevronDown, Layers, Square, SquareCheck } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { ignPlanOverlayIds, ignPlanOverlays, mapBasemapIds, mapBasemaps } from '../../lib/mapBasemaps'
import type { IgnPlanOptions, IgnPlanOverlayId, MapBasemapId } from '../../lib/mapBasemaps'
import { Button } from '../ui/form'

const choiceClass = 'flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left text-sm text-bark hover:bg-leaf-pale focus-visible:bg-leaf-pale'

export function MapBasemapMenu({ active, select, planOptions, toggleOverlay }: {
  active: MapBasemapId
  select: (id: MapBasemapId) => void
  planOptions: IgnPlanOptions
  toggleOverlay: (id: IgnPlanOverlayId) => void
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const items = useRef<(HTMLButtonElement | null)[]>([])
  const focusOnOpen = useRef(0)
  const menuId = useId()
  const hasPlanOptions = active === 'ignPlan'
  const count = mapBasemapIds.length + (hasPlanOptions ? ignPlanOverlayIds.length : 0)

  useEffect(() => {
    if (!open) return
    items.current[focusOnOpen.current]?.focus()
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) {
        // Le clic garde sa cible si elle peut elle-même prendre le focus.
        if (root.current?.contains(document.activeElement)) trigger.current?.focus()
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open])

  function show(index: number) {
    focusOnOpen.current = index
    setOpen(true)
  }

  function close() {
    trigger.current?.focus()
    setOpen(false)
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = {
      ArrowDown: (index + 1) % count,
      ArrowUp: (index + count - 1) % count,
      Home: 0,
      End: count - 1,
    }
    if (Object.prototype.hasOwnProperty.call(next, event.key)) {
      event.preventDefault()
      items.current[next[event.key as keyof typeof next]]?.focus()
    }
  }

  return (
    <div ref={root} className="relative z-10 ml-auto mb-2 w-fit justify-self-end"
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}
      onKeyDown={event => {
        if (!open || event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        close()
      }}>
      <Button ref={trigger} id={`${menuId}-button`} type="button"
        size="petit" variant="secondaire" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
        onClick={() => open ? close() : show(mapBasemapIds.indexOf(active))}
        onKeyDown={event => {
          if (open || !['ArrowDown', 'ArrowUp'].includes(event.key)) return
          event.preventDefault()
          show(event.key === 'ArrowDown' ? 0 : count - 1)
        }}>
        <Layers size={16} aria-hidden="true" />
        Fond de carte
        <ChevronDown size={16} aria-hidden="true" className={open ? 'rotate-180' : ''} />
      </Button>
      {open && <div id={menuId} role="menu" aria-labelledby={`${menuId}-button`}
        className="absolute right-0 top-full mt-1 max-h-52 w-48 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-lg border border-line bg-white p-1 shadow-lg">
        {mapBasemapIds.map((id, index) => (
          <button key={id} ref={node => { items.current[index] = node }}
            type="button" role="menuitemradio" aria-checked={active === id} tabIndex={-1}
            className={choiceClass}
            onKeyDown={event => navigate(event, index)}
            onClick={() => { select(id); close() }}>
            <span className="w-4 shrink-0" aria-hidden="true">{active === id && <Check size={16} />}</span>
            {mapBasemaps[id].label}
          </button>
        ))}
        {hasPlanOptions && <div role="group" aria-labelledby={`${menuId}-plan`} className="mt-1 border-t border-line pt-1">
          <div id={`${menuId}-plan`} className="px-2 py-1 text-xs font-bold text-mist">Options du Plan IGN</div>
          {ignPlanOverlayIds.map((id, index) => {
            const position = mapBasemapIds.length + index
            const Icon = planOptions[id] ? SquareCheck : Square
            return <button key={id} ref={node => { items.current[position] = node }}
              type="button" role="menuitemcheckbox" aria-checked={planOptions[id]} tabIndex={-1}
              className={choiceClass} onKeyDown={event => navigate(event, position)}
              onClick={() => toggleOverlay(id)}>
              <Icon size={16} aria-hidden="true" className="shrink-0" />
              {ignPlanOverlays[id].label}
            </button>
          })}
        </div>}
      </div>}
    </div>
  )
}
