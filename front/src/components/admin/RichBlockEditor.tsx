import { useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Bold, Check, ChevronDown, Eraser, Italic, Link2, Redo2, RotateCcw, Strikethrough, Subscript, Superscript, Underline, Undo2 } from 'lucide-react'
import { redo, redoDepth, undo, undoDepth } from 'prosemirror-history'
import { EditorState } from 'prosemirror-state'
import type { Command } from 'prosemirror-state'
import type { Node } from 'prosemirror-model'
import { EditorView } from 'prosemirror-view'
import 'prosemirror-view/style/prosemirror.css'
import { estLienAutorise } from '../../lib/contentLinks'
import { defaultRichColor, isRichColor, plainRichText, richAlignments, richColorPalette, richColors } from '../../lib/richText'
import type { BlockFormatting, RichColor, RichMark } from '../../lib/richText'
import {
  clearRichMarks, linkSelection, richDocument, richEditorState, richLines,
  richParagraph, richSchema, selectionMarks, setRichColor, toggleRichMark,
} from '../../lib/richTextEditor'
import type { Block } from '../../types'
import { Button, Input } from '../ui/form'

const controls: { mark: RichMark; label: string; icon: typeof Bold; shortcut?: string }[] = [
  { mark: 'bold', label: 'Gras', icon: Bold, shortcut: 'Ctrl+B' },
  { mark: 'italic', label: 'Italique', icon: Italic, shortcut: 'Ctrl+I' },
  { mark: 'underline', label: 'Souligner', icon: Underline, shortcut: 'Ctrl+U' },
  { mark: 'strike', label: 'Barrer', icon: Strikethrough },
  { mark: 'sup', label: 'Exposant', icon: Superscript },
  { mark: 'sub', label: 'Indice', icon: Subscript },
]

function documentFor(block: Block) {
  if (block.type === 'liste') {
    return richDocument(block.format?.richItems?.map(item => item.segments)
      ?? block.items?.map(text => [{ text }]) ?? [])
  }
  return richDocument([block.format?.richText ?? [{ text: block.text ?? '' }]])
}

function segmentKey(doc: Node, list: boolean) {
  const lines = richLines(doc)
  return JSON.stringify(list ? lines : richParagraph(lines))
}

const toolStyle = 'inline-flex size-11 shrink-0 items-center justify-center rounded-md border border-transparent text-bark hover:bg-leaf-pale focus-visible:outline-2 focus-visible:outline-forest aria-pressed:border-forest aria-pressed:bg-leaf-pale disabled:opacity-40'
const fieldStyle = 'min-h-10 max-w-full rounded-lg border border-controle bg-white px-2 text-sm text-bark'
const colors = Object.keys(richColorPalette).filter(isRichColor)

function Tool({ label, icon: Icon, pressed, disabled, onClick, shortcut, children }: {
  label: string; icon?: typeof Bold; pressed?: boolean; disabled?: boolean; onClick: () => void; shortcut?: string; children?: ReactNode
}) {
  return <button type="button" className={toolStyle} aria-label={label}
    title={shortcut ? `${label} (${shortcut}, ou ⌘ sur Mac)` : label}
    aria-keyshortcuts={shortcut ? `${shortcut.replace('Ctrl', 'Control')} ${shortcut.replace('Ctrl', 'Meta')}` : undefined}
    aria-pressed={pressed} disabled={disabled}
    onMouseDown={event => event.preventDefault()} onClick={onClick}>
    {Icon && <Icon className="size-4" aria-hidden="true" />}
    {children}
  </button>
}

function ColorSwatch({ color }: { color?: RichColor }) {
  return <span aria-hidden="true" data-rich-color={color} className="size-5 shrink-0 rounded-full bg-current text-bark" />
}

export function RichBlockEditor({ block, onChange, error }: {
  block: Block; onChange: (patch: Partial<Block>) => void; error?: string
}) {
  const host = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView>()
  const latest = useRef({ block, onChange })
  const [state, setState] = useState<EditorState>()
  const [link, setLink] = useState<ReturnType<typeof linkSelection>>()
  const [address, setAddress] = useState('')
  const [linkError, setLinkError] = useState('')
  const linkInput = useRef<HTMLInputElement>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const paletteButton = useRef<HTMLButtonElement>(null)
  const list = block.type === 'liste'
  const id = `blk-${block.id}`
  const label = list ? 'Éléments de la liste' : block.type === 'paragraphe' ? 'Texte du paragraphe' : 'Texte du bloc'
  const format = block.format
  latest.current = { block, onChange }

  function showLink(current: EditorState) {
    const selection = linkSelection(current)
    if (selection.from === selection.to) return false
    setLink(selection)
    setAddress(selection.href ?? '')
    setLinkError('')
    return true
  }

  useLayoutEffect(() => {
    if (!host.current) return
    const view = new EditorView(host.current, {
      state: richEditorState(documentFor(latest.current.block), showLink),
      handleClick: (_view, _pos, event) => {
        // Dans l’éditeur, un clic sert à placer le curseur, même sur un lien.
        if (event.target instanceof Element && event.target.closest('a')) event.preventDefault()
        return false
      },
      dispatchTransaction(transaction) {
        const next = view.state.apply(transaction)
        view.updateState(next)
        setState(next)
        if (!transaction.docChanged) return
        const current = latest.current
        const lines = richLines(next.doc)
        if (current.block.type === 'liste') {
          current.onChange({
            items: lines.map(plainRichText),
            format: { ...current.block.format, richItems: lines.map(segments => ({ segments })) },
          })
        } else {
          const richText = richParagraph(lines)
          current.onChange({ text: plainRichText(richText), format: { ...current.block.format, richText } })
        }
      },
    })
    viewRef.current = view
    setState(view.state)
    return () => { view.destroy(); viewRef.current = undefined }
  }, [])

  useLayoutEffect(() => {
    const view = viewRef.current
    if (!view) return
    const doc = documentFor(block)
    if (segmentKey(doc, list) !== segmentKey(view.state.doc, list)) {
      const external = richEditorState(doc, showLink)
      view.updateState(external)
      setState(external)
    }
  }, [block, list])

  useLayoutEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.setProps({ attributes: {
      id, role: 'textbox', 'aria-multiline': 'true', 'aria-labelledby': `${id}-label`,
      'aria-describedby': list || error ? [list && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') : '',
      'aria-invalid': error ? 'true' : 'false',
      'data-rich-align': format?.alignment ?? '',
      'data-rich-color': defaultRichColor,
    } })
  }, [error, format?.alignment, id, list])

  useLayoutEffect(() => {
    if (link) linkInput.current?.focus()
  }, [link])

  const execute = (command: Command) => {
    const view = viewRef.current
    if (view) {
      command(view.state, view.dispatch, view)
      view.focus()
    }
  }
  const patchFormat = (patch: BlockFormatting) => onChange({ format: { ...format, ...patch } })
  const active = state ? selectionMarks(state) : []
  const selection = state && linkSelection(state)
  const colorMark = richSchema.marks.color
  const selectedColor: RichColor | undefined = colorMark.isInSet(active)?.attrs.value
  let mixedColors = false
  if (state && !state.selection.empty && !selectedColor) {
    state.doc.nodesBetween(state.selection.from, state.selection.to, node => {
      const color = colorMark.isInSet(node.marks)?.attrs.value
      if (color && color !== defaultRichColor) mixedColors = true
    })
  }
  const activeColor = mixedColors ? undefined : selectedColor ?? defaultRichColor

  function changeColor(color?: RichColor) {
    setPaletteOpen(false)
    execute(setRichColor(color === defaultRichColor ? undefined : color))
  }

  function closeLink() {
    setLink(undefined)
    viewRef.current?.focus()
  }

  function saveLink(remove = false) {
    const view = viewRef.current
    if (!view || !link) return
    const href = address.trim()
    if (!remove && (href.length > 2048 || !estLienAutorise(href))) {
      setLinkError('Saisissez une adresse autorisée.')
      return
    }
    const type = richSchema.marks.link
    const change = view.state.tr.removeMark(link.from, link.to, type)
    if (!remove) change.addMark(link.from, link.to, type.create({ href }))
    view.dispatch(change)
    closeLink()
  }

  return <div className="min-w-0 space-y-2">
    <p id={`${id}-label`} className="text-sm font-bold text-bark">{label}</p>
    <div role="group" aria-label="Mise en forme du texte" className="flex flex-wrap items-center gap-1">
      {controls.map(({ mark, ...control }) => <Tool key={mark} {...control}
        pressed={active.some(value => value.type === richSchema.marks[mark])} onClick={() => execute(toggleRichMark(mark))} />)}
      <Tool label="Lien intégré" icon={Link2} shortcut="Ctrl+K" pressed={Boolean(selection?.href)}
        disabled={!selection || selection.from === selection.to} onClick={() => state && showLink(state)} />
      <Tool label="Effacer la mise en forme" icon={Eraser} onClick={() => execute(clearRichMarks)} />
      <Tool label="Annuler" icon={Undo2} shortcut="Ctrl+Z" disabled={!state || !undoDepth(state)} onClick={() => execute(undo)} />
      <Tool label="Rétablir" icon={Redo2} disabled={!state || !redoDepth(state)} onClick={() => execute(redo)} />
      <div className="flex items-center gap-1 text-sm">
        <label htmlFor={`${id}-alignment`}>Alignement</label>
        <select id={`${id}-alignment`} className={fieldStyle} value={format?.alignment ?? 'left'}
          onChange={event => patchFormat({ alignment: event.target.value as BlockFormatting['alignment'] })}>
          {Object.entries(richAlignments).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select>
      </div>
      <Button ref={paletteButton} size="petit" variant="fantome" className="focus-visible:outline-2 focus-visible:outline-forest"
        aria-expanded={paletteOpen} aria-controls={paletteOpen ? `${id}-palette` : undefined}
        onMouseDown={event => event.preventDefault()} onClick={() => setPaletteOpen(open => !open)}>
        <ColorSwatch color={activeColor} />
        Couleur
        <span className="sr-only"> du texte, {activeColor ? richColors[activeColor] : 'couleurs multiples'}</span>
        <ChevronDown className="size-4" aria-hidden="true" />
      </Button>
      {paletteOpen && <div id={`${id}-palette`} role="group" aria-label="Palette de couleurs du texte"
        className="flex w-fit max-w-full flex-wrap rounded-lg border border-controle bg-white p-1"
        onKeyDown={event => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          setPaletteOpen(false)
          paletteButton.current?.focus()
        }}>
        {colors.map(color => <Tool key={color} label={richColors[color]} pressed={activeColor === color} onClick={() => changeColor(color)}>
          <span className="relative inline-flex">
            <ColorSwatch color={color} />
            {activeColor === color && <Check aria-hidden="true" className="absolute -end-2 -top-2 size-3.5 rounded-full bg-white text-bark" />}
          </span>
        </Tool>)}
        <Tool label="Réinitialiser la couleur" icon={RotateCcw} onClick={() => changeColor()} />
      </div>}
    </div>
    {link && <div className="flex flex-wrap items-start gap-2 rounded-lg border border-line p-2"
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); closeLink() }
        if (event.key === 'Enter' && event.target === linkInput.current) { event.preventDefault(); saveLink() }
      }}>
      <label className="min-w-40 flex-1 text-sm">
        Adresse du lien
        <Input ref={linkInput} value={address} onChange={event => { setAddress(event.target.value); setLinkError('') }}
          invalid={Boolean(linkError)} describedBy={linkError ? `${id}-link-error` : undefined}
          maxLength={2048} />
      </label>
      <div className="flex flex-wrap gap-1 pt-5">
        <Button type="button" size="petit" onClick={() => saveLink()}>Appliquer</Button>
        {link.href && <Button type="button" size="petit" variant="secondaire" onClick={() => saveLink(true)}>Supprimer le lien</Button>}
        <Button type="button" size="petit" variant="fantome" onClick={closeLink}>Annuler</Button>
      </div>
      {linkError && <p id={`${id}-link-error`} role="alert" className="text-sm text-brique">{linkError}</p>}
    </div>}
    {list && <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-1 text-sm">
        <label htmlFor={`${id}-list-type`}>Type de liste</label>
        <select id={`${id}-list-type`} className={fieldStyle} value={format?.ordered ? 'ordered' : 'unordered'}
          onChange={event => patchFormat({ ordered: event.target.value === 'ordered', start: undefined })}>
          <option value="unordered">À puces</option>
          <option value="ordered">Numérotée</option>
        </select>
      </div>
      {format?.ordered && <label className="flex items-center gap-1 text-sm">
        Numéro de départ
        <Input className="w-28" type="number" min={1} max={1000000} step={1} value={format.start ?? ''}
          placeholder="1" onChange={event => patchFormat({ start: event.target.value === '' ? undefined : event.target.valueAsNumber })} />
      </label>}
      <p className="text-sm text-mist" id={`${id}-hint`}>Entrée ajoute un élément. Maj + Entrée ajoute un retour à la ligne.</p>
    </div>}
    <div ref={host} className={`rich-editor min-w-0 rounded-lg border bg-white focus-within:outline-2 focus-within:outline-forest ${error ? 'border-brique' : 'border-controle'}`}
      data-list-editor={list || undefined} />
    {error && <p id={`${id}-error`} className="text-sm text-brique">{error}</p>}
  </div>
}
