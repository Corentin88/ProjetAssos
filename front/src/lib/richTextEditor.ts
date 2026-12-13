import { baseKeymap, toggleMark } from 'prosemirror-commands'
import { history, redo, undo } from 'prosemirror-history'
import { keymap } from 'prosemirror-keymap'
import { Schema } from 'prosemirror-model'
import type { Mark, MarkSpec, Node } from 'prosemirror-model'
import { EditorState } from 'prosemirror-state'
import type { Command } from 'prosemirror-state'
import { estLienAutorise } from './contentLinks.ts'
import { isRichColor, richMarks } from './richText.ts'
import type { RichColor, RichMark, RichSegment } from './richText'

const markSpecs: Record<RichMark, MarkSpec> = {
  bold: {
    parseDOM: [
      { tag: 'strong' }, { tag: 'b', getAttrs: element => element.style.fontWeight !== 'normal' && null },
      { style: 'font-weight', getAttrs: value => /^(bold(er)?|[6-9]00)$/.test(value) && null },
    ],
    toDOM: () => ['strong', 0],
  },
  italic: {
    parseDOM: [{ tag: 'em' }, { tag: 'i' }, { style: 'font-style=italic' }],
    toDOM: () => ['em', 0],
  },
  underline: {
    parseDOM: [{ tag: 'u' }, ...decoration('underline')],
    toDOM: () => ['u', 0],
  },
  strike: {
    parseDOM: [{ tag: 's' }, { tag: 'strike' }, { tag: 'del' }, ...decoration('line-through')],
    toDOM: () => ['s', 0],
  },
  sup: {
    excludes: 'sub',
    parseDOM: [{ tag: 'sup' }, { style: 'vertical-align=super' }],
    toDOM: () => ['sup', 0],
  },
  sub: {
    excludes: 'sup',
    parseDOM: [{ tag: 'sub' }, { style: 'vertical-align=sub' }],
    toDOM: () => ['sub', 0],
  },
}

function decoration(value: string) {
  return ['text-decoration', 'text-decoration-line'].map(style => ({
    style, consuming: false, getAttrs: (source: string) => source.split(/\s+/).includes(value) && null,
  }))
}

// Le presse-papiers passe par ce schéma : seuls ces nœuds et formats sont interprétés.
const clipboardColors: Record<string, RichColor> = {
  '#20573f': 'forest', 'rgb(32, 87, 63)': 'forest',
  '#8a4a16': 'ochre', 'rgb(138, 74, 22)': 'ochre',
  '#b3392b': 'brick', 'rgb(179, 57, 43)': 'brick',
}

export const richSchema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: {
      content: 'inline*', group: 'block',
      parseDOM: ['p', 'div', 'li', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map(tag => ({ tag })),
      toDOM: () => ['p', 0],
    },
    text: { group: 'inline' },
    hard_break: { inline: true, group: 'inline', selectable: false, parseDOM: [{ tag: 'br' }], toDOM: () => ['br'] },
  },
  marks: {
    link: {
      attrs: { href: {} }, inclusive: false,
      parseDOM: [{ tag: 'a[href]', getAttrs: element => {
        const href = element.getAttribute('href')?.trim() ?? ''
        return href.length <= 2048 && estLienAutorise(href) ? { href } : false
      } }],
      toDOM: mark => ['a', { href: mark.attrs.href, class: 'rich-link' }, 0],
    },
    ...markSpecs,
    color: {
      attrs: { value: {} },
      parseDOM: [
        { tag: 'span[data-rich-color]', getAttrs: element => {
          const value = element.dataset.richColor
          return value && isRichColor(value) ? { value } : false
        } },
        { style: 'color', getAttrs: value => {
          const color = clipboardColors[value]
          return typeof color === 'string' && isRichColor(color) ? { value: color } : false
        } },
      ],
      toDOM: mark => ['span', { 'data-rich-color': mark.attrs.value }, 0],
    },
  },
})

export function richDocument(lines: RichSegment[][]): Node {
  const { nodes, marks } = richSchema
  const paragraphs = (lines.length ? lines : [[]]).map(line => {
    const children = line.flatMap(({ text, marks: styles, color, href }) => {
      const active: Mark[] = (styles ?? []).filter(mark => richMarks.includes(mark)).map(mark => marks[mark].create())
      if (color && isRichColor(color)) active.push(marks.color.create({ value: color }))
      if (href && estLienAutorise(href)) active.push(marks.link.create({ href }))
      return text.split('\n').flatMap((part, index) => [
        ...(index ? [nodes.hard_break.create(null, null, active)] : []),
        ...(part ? [richSchema.text(part, active)] : []),
      ])
    })
    return nodes.paragraph.create(null, children)
  })
  return nodes.doc.create(null, paragraphs)
}

function push(segment: RichSegment, output: RichSegment[]) {
  const last = output[output.length - 1]
  if (last && last.color === segment.color && last.href === segment.href &&
    (last.marks ?? []).join() === (segment.marks ?? []).join()) last.text += segment.text
  else output.push(segment)
}

export function richLines(doc: Node) {
  const lines: RichSegment[][] = []
  doc.forEach(paragraph => {
    const result: RichSegment[] = []
    paragraph.forEach(node => {
      const segment: RichSegment = { text: node.text ?? '\n' }
      const styles = richMarks.filter(mark => node.marks.some(value => value.type.name === mark))
      if (styles.length) segment.marks = styles
      const color = node.marks.find(mark => mark.type.name === 'color')
      const link = node.marks.find(mark => mark.type.name === 'link')
      if (color) segment.color = color.attrs.value
      if (link) segment.href = link.attrs.href
      push(segment, result)
    })
    lines.push(result)
  })
  return lines
}

export function richParagraph(lines: RichSegment[][]) {
  const text: RichSegment[] = []
  lines.forEach((line, index) => {
    if (index) push({ text: '\n' }, text)
    line.forEach(segment => push({ ...segment }, text))
  })
  return text
}

export const toggleRichMark = (mark: RichMark) => toggleMark(richSchema.marks[mark], null, { removeWhenPresent: false })

export const setRichColor = (color?: RichColor): Command => (state, dispatch) => {
  const { from, to, empty } = state.selection
  const type = richSchema.marks.color
  const transaction = empty ? state.tr.removeStoredMark(type) : state.tr.removeMark(from, to, type)
  if (color) {
    const mark = type.create({ value: color })
    if (empty) transaction.addStoredMark(mark)
    else transaction.addMark(from, to, mark)
  }
  dispatch?.(transaction)
  return true
}

export function selectionMarks(state: EditorState): readonly Mark[] {
  if (state.selection.empty) return state.storedMarks ?? state.selection.$from.marks()
  let common: Mark[] | undefined
  state.doc.nodesBetween(state.selection.from, state.selection.to, node => {
    if (!node.isInline) return
    common = common ? common.filter(mark => mark.isInSet(node.marks)) : [...node.marks]
  })
  return common ?? []
}

export function linkSelection(state: EditorState) {
  const { from, to, $from, $to } = state.selection
  const type = richSchema.marks.link
  const selected = type.isInSet(selectionMarks(state)) ||
    (from === to && (type.isInSet($from.nodeAfter?.marks ?? []) || type.isInSet($from.nodeBefore?.marks ?? [])))
  if (selected && $from.sameParent($to)) {
    // Étend le lien édité à ses éventuels segments adjacents (gras, couleur…).
    const runs: { from: number; to: number }[] = []
    const start = $from.start()
    $from.parent.forEach((node, offset) => {
      if (selected.isInSet(node.marks)) {
        const previous = runs[runs.length - 1]
        const left = start + offset
        if (previous?.to === left) previous.to += node.nodeSize
        else runs.push({ from: left, to: left + node.nodeSize })
      }
    })
    return { ...(runs.find(run => run.from <= from && run.to >= to) ?? { from, to }), href: selected.attrs.href as string }
  }
  return { from, to, href: selected ? selected.attrs.href as string : undefined }
}

export const clearRichMarks: Command = (state, dispatch) => {
  const { from, to, empty } = state.selection
  dispatch?.(empty ? state.tr.setStoredMarks([]) : state.tr.removeMark(from, to))
  return true
}

export function richEditorState(doc: Node, editLink: Command) {
  return EditorState.create({
    doc,
    plugins: [
      history(),
      keymap({
        'Mod-b': toggleRichMark('bold'), 'Mod-i': toggleRichMark('italic'),
        'Mod-u': toggleRichMark('underline'), 'Mod-k': editLink,
        'Mod-z': undo, 'Mod-Shift-z': redo, 'Mod-y': redo,
        'Shift-Enter': (state, dispatch) => {
          dispatch?.(state.tr.replaceSelectionWith(richSchema.nodes.hard_break.create()).scrollIntoView())
          return true
        },
      }),
      keymap(baseKeymap),
    ],
  })
}
