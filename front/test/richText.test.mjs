import assert from 'node:assert/strict'
import test from 'node:test'
import { redo, undo } from 'prosemirror-history'
import { TextSelection } from 'prosemirror-state'
import { estLienAutorise } from '../src/lib/contentLinks.ts'
import { defaultRichColor, formattingError, plainRichText, richColorPalette } from '../src/lib/richText.ts'
import {
  clearRichMarks, linkSelection, richDocument, richEditorState, richLines,
  richParagraph, richSchema, selectionMarks, setRichColor, toggleRichMark,
} from '../src/lib/richTextEditor.ts'

function editor(lines) {
  let state = richEditorState(richDocument(lines), () => false)
  const dispatch = transaction => { state = state.apply(transaction) }
  return {
    select: (from, to = from) => dispatch(state.tr.setSelection(TextSelection.create(state.doc, from, to))),
    command: command => command(state, dispatch),
    change: build => dispatch(build(state.tr)),
    get state() { return state },
    get content() { return richLines(state.doc) },
  }
}

test('préserve les espaces, sauts de ligne et emojis du texte historique', () => {
  const text = '  Départ\n\nArches 👉  '
  const input = editor([[{ text }], [{ text: 'Deuxième' }]])
  assert.deepEqual(input.content, [[{ text }], [{ text: 'Deuxième' }]])
  assert.equal(plainRichText(richParagraph(input.content)), text + '\nDeuxième')
})

test('combine les formats, remplace exposant par indice et efface les marques', () => {
  const input = editor([[{ text: 'CAPSC' }]])
  input.select(1, 6)
  for (const mark of ['bold', 'italic', 'underline', 'strike', 'sup', 'sub']) input.command(toggleRichMark(mark))
  assert.deepEqual(input.content[0][0].marks, ['bold', 'italic', 'underline', 'strike', 'sub'])
  assert.equal(selectionMarks(input.state).length, 5)
  input.command(clearRichMarks)
  assert.deepEqual(input.content, [[{ text: 'CAPSC' }]])
})

test('modifie le lien entier à travers plusieurs marques, puis le retire', () => {
  const href = '/association'
  const input = editor([[{ text: 'A', href }, { text: 'B', href, marks: ['bold'] }, { text: 'C', href }]])
  input.select(3)
  assert.deepEqual(linkSelection(input.state), { from: 1, to: 4, href })
  const type = richSchema.marks.link
  input.change(tr => tr.removeMark(1, 4, type).addMark(1, 4, type.create({ href: '/actualites' })))
  assert.equal(input.content[0][2].href, '/actualites')
  input.change(tr => tr.removeMark(1, 4, type))
  assert.equal(plainRichText(input.content[0]), 'ABC')
  assert.ok(input.content[0].every(segment => !segment.href))
  for (const url of ['javascript:1', 'data:text/html,test', 'file:///a', '//example.org', '/\\example.org', 'https://a@b.test/'])
    assert.equal(estLienAutorise(url), false)
})

test('garde la mise en forme des lignes et annule puis rétablit une couleur', () => {
  const input = editor([[{ text: 'Un', marks: ['bold'] }], [{ text: 'Deux' }]])
  const type = richSchema.marks.color
  input.change(tr => tr.addMark(1, 3, type.create({ value: 'brick' })))
  assert.equal(input.content[0][0].color, 'brick')
  input.command(undo)
  assert.equal(input.content[0][0].color, undefined)
  input.command(redo)
  assert.equal(input.content[0][0].color, 'brick')
  assert.equal(input.content[1][0].text, 'Deux')
  assert.equal(formattingError({ ordered: true, start: 4 }), undefined)
  assert.ok(formattingError({ ordered: true, start: 0 }))
})

test('propose le neutre en premier et conserve la sélection et les autres marques', () => {
  const input = editor([[{ text: 'CAPSC', marks: ['bold'] }]])
  input.select(2, 5)
  const colors = [
    'neutral', 'forest', 'brick', 'ochre', 'blue', 'navy', 'turquoise', 'orange', 'yellow', 'purple', 'pink', 'brown',
    'neutral-muted',
  ]
  assert.equal(input.content[0][0].color, undefined)
  assert.equal(defaultRichColor, 'neutral')
  assert.deepEqual(Object.keys(richColorPalette), colors)
  for (const color of colors) {
    input.command(setRichColor(color))
    assert.deepEqual(input.content[0], [
      { text: 'C', marks: ['bold'] }, { text: 'APS', marks: ['bold'], color }, { text: 'C', marks: ['bold'] },
    ])
    assert.deepEqual(editor(input.content).content, input.content)
    assert.deepEqual([input.state.selection.from, input.state.selection.to], [2, 5])
  }
  input.command(setRichColor())
  assert.deepEqual(input.content, [[{ text: 'CAPSC', marks: ['bold'] }]])
})

test('recharge le gris historique après son retrait du nuancier', () => {
  const content = [[{ text: 'CAPSC', color: 'gray' }]]
  assert.deepEqual(editor(content).content, content)
})
