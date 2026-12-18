import { useState } from 'react'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { BlockEditor } from '../../src/components/admin/BlockEditor'
import { RichBlockEditor } from '../../src/components/admin/RichBlockEditor'
import type { Block } from '../../src/types'

vi.mock('../../src/lib/auth', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/lib/auth')>(),
  protectedRequest: vi.fn(async () => { throw new Error('aucun appel réseau attendu') }),
  useCurrentUser: () => ({ id: 'admin-1' }),
}))
vi.mock('../../src/components/admin/MediaPicker', () => ({ MediaPicker: () => null }))

/** Éditeur contrôlé comme dans la page d'article : l'état des blocs est tenu par le parent. */
function renderEditor(initial: Block[], contexte: 'article' | 'association' = 'article', errors?: Record<string, string>) {
  let blocks = initial
  function Parent() {
    const [value, setValue] = useState(initial)
    return <BlockEditor blocks={value} contexte={contexte} errors={errors} onChange={next => setValue(previous => {
      blocks = typeof next === 'function' ? next(previous) : next
      return blocks
    })} />
  }
  render(<Parent />)
  return { blocks: () => blocks }
}

const items = () => screen.getAllByRole('listitem').filter(item => /bloc \d+ sur \d+/.test(item.textContent ?? ''))

describe('BlockEditor', () => {
  it('ajoute des blocs avec leurs valeurs initiales', async () => {
    const user = userEvent.setup()
    const { blocks } = renderEditor([])
    expect(screen.getByText(/Aucun bloc/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Ajouter un bloc' }))
    await user.click(screen.getByRole('button', { name: 'Liste' }))
    // Le menu se referme après l'ajout.
    expect(screen.getByRole('button', { name: 'Ajouter un bloc' }).getAttribute('aria-expanded')).toBe('false')
    await user.click(screen.getByRole('button', { name: 'Ajouter un bloc' }))
    await user.click(screen.getByRole('button', { name: 'Titre' }))
    expect(blocks().map(block => block.type)).toEqual(['liste', 'titre'])
    expect(blocks()[0].items).toEqual(['Premier élément', 'Deuxième élément'])
    expect(new Set(blocks().map(block => block.id)).size).toBe(2)
    expect(within(items()[1]).getByText('bloc 2 sur 2')).toBeTruthy()
  })

  it('déplace et supprime après confirmation en conservant les valeurs saisies', async () => {
    const user = userEvent.setup()
    const { blocks } = renderEditor([
      { id: 'a', type: 'titre', text: 'Introduction' },
      { id: 'b', type: 'paragraphe', text: '' },
      { id: 'c', type: 'citation', text: 'Fin' },
    ])
    const paragraphe = () => screen.findByRole('textbox', { name: 'Texte du paragraphe' })
    expect((await paragraphe()).textContent).toBe('')
    const [first, second, third] = items()
    expect(within(first).getByRole('button', { name: 'Monter' }).hasAttribute('disabled')).toBe(true)
    expect(within(third).getByRole('button', { name: 'Descendre' }).hasAttribute('disabled')).toBe(true)

    await user.click(within(second).getByRole('button', { name: 'Monter' }))
    expect(blocks().map(block => block.id)).toEqual(['b', 'a', 'c'])
    // L'éditeur du paragraphe suit son bloc déplacé.
    expect(within(items()[0]).getByRole('textbox', { name: 'Texte du paragraphe' })).toBe(await paragraphe())

    await user.click(within(items()[2]).getByRole('button', { name: 'Supprimer le bloc' }))
    const dialog = screen.getByRole('dialog', { name: 'Supprimer ce bloc ?' })
    await user.click(within(dialog).getByRole('button', { name: 'Annuler' }))
    expect(blocks()).toHaveLength(3)
    await user.click(within(items()[2]).getByRole('button', { name: 'Supprimer le bloc' }))
    await user.click(within(screen.getByRole('dialog', { name: 'Supprimer ce bloc ?' })).getByRole('button', { name: 'Supprimer le bloc' }))
    expect(blocks()).toEqual([
      { id: 'b', type: 'paragraphe', text: '' },
      { id: 'a', type: 'titre', text: 'Introduction' },
    ])
  })

  it('vidéo : adresse reconnue ou non, et erreur du parent reliée au champ', async () => {
    const user = userEvent.setup()
    const { blocks } = renderEditor([{ id: 'v', type: 'video', url: '' }], 'article', { 'blk-v': 'Adresse YouTube invalide.' })
    const field = screen.getByRole('textbox', { name: /^Adresse de la vidéo YouTube/ })
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText('Adresse YouTube invalide.')).toBeTruthy()
    expect(screen.getByText(/^Exemples acceptés/)).toBeTruthy()
    await user.type(field, 'https://youtu.be/dQw4w9WgXcQ')
    expect(screen.getByText('Adresse reconnue : le lecteur sera intégré à l\'article.')).toBeTruthy()
    expect(blocks()[0].url).toBe('https://youtu.be/dQw4w9WgXcQ')
  })

  it.each(['article', 'association'] as const)('%s : éditeur enrichi chargé à la demande pour les blocs de texte', async contexte => {
    renderEditor([{ id: 'p', type: 'paragraphe', text: 'Texte existant' }], contexte)
    const editor = await screen.findByRole('textbox', { name: 'Texte du paragraphe' })
    expect(editor.getAttribute('contenteditable')).toBe('true')
    expect(editor.textContent).toBe('Texte existant')
    expect(screen.getByRole('group', { name: 'Mise en forme du texte' })).toBeTruthy()
  })

  it('page Association : mêmes types de blocs que les articles, textes adaptés à la page', async () => {
    const user = userEvent.setup()
    renderEditor([{ id: 'v', type: 'video', url: 'https://youtu.be/dQw4w9WgXcQ' }], 'association')
    expect(screen.getByRole('heading', { name: 'Contenu de la page (blocs)' })).toBeTruthy()
    expect(screen.queryByText(/Contenu de l'article/)).toBeNull()
    expect(screen.getByText('Adresse reconnue : le lecteur sera intégré à la page.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Ajouter un bloc' }))
    for (const nom of ['Carrousel', 'Document PDF', 'Document / Fichier', 'Randonnée / GPX', 'Carte / Localisation'])
      expect(screen.getByRole('button', { name: nom })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Fermer le menu d\'ajout' }))
    await user.click(screen.getByRole('button', { name: 'Supprimer le bloc' }))
    expect(screen.getByText(/La page publique n'est modifiée qu'après « Enregistrer la page »/)).toBeTruthy()
  })
})

describe('RichBlockEditor', () => {
  function renderRich(block: Block, error?: string) {
    const onChange = vi.fn()
    const view = render(<RichBlockEditor block={block} onChange={onChange} error={error} />)
    return { ...view, onChange, editor: screen.getByRole('textbox') }
  }

  it('sérialise une modification du texte en texte brut et segments enrichis', async () => {
    const { editor, onChange } = renderRich({ id: 'p', type: 'paragraphe', text: 'Bonjour' })
    // Modification du DOM telle que le navigateur la produit pendant la frappe ; ProseMirror la relit.
    const text = editor.querySelector('p')!.firstChild as Text
    await act(async () => { text.data = 'Bonjour à tous' })
    await waitFor(() => expect(onChange).toHaveBeenCalled())
    expect(onChange.mock.lastCall![0]).toMatchObject({ text: 'Bonjour à tous', format: { richText: [{ text: 'Bonjour à tous' }] } })
  })

  it('liste : éléments restitués, type de liste et numéro de départ transmis', async () => {
    const user = userEvent.setup()
    const { editor, onChange, rerender } = renderRich({ id: 'l', type: 'liste', items: ['Pain', 'Fromage'] })
    expect([...editor.querySelectorAll('p')].map(line => line.textContent)).toEqual(['Pain', 'Fromage'])
    expect(editor.getAttribute('aria-describedby')).toBe('blk-l-hint')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Type de liste' }), 'Numérotée')
    expect(onChange).toHaveBeenLastCalledWith({ format: { ordered: true, start: undefined } })

    rerender(<RichBlockEditor block={{ id: 'l', type: 'liste', items: ['Pain', 'Fromage'], format: { ordered: true } }} onChange={onChange} />)
    await user.type(screen.getByRole('spinbutton', { name: 'Numéro de départ' }), '3')
    expect(onChange).toHaveBeenLastCalledWith({ format: { ordered: true, start: 3 } })
    // Le contenu n'est pas réinitialisé par un changement de mise en forme.
    expect([...editor.querySelectorAll('p')].map(line => line.textContent)).toEqual(['Pain', 'Fromage'])
  })

  it('valeur externe : contenu remplacé seulement s’il diffère, erreur signalée', () => {
    const onChange = vi.fn()
    const { rerender } = render(<RichBlockEditor block={{ id: 't', type: 'titre', text: 'Ancien' }} onChange={onChange} />)
    rerender(<RichBlockEditor block={{ id: 't', type: 'titre', text: 'Nouveau titre' }} onChange={onChange} error="Le titre est obligatoire." />)
    const editor = screen.getByRole('textbox', { name: 'Texte du bloc' })
    expect(editor.textContent).toBe('Nouveau titre')
    expect(editor.getAttribute('aria-invalid')).toBe('true')
    expect(editor.getAttribute('aria-describedby')).toBe('blk-t-error')
    expect(screen.getByText('Le titre est obligatoire.')).toBeTruthy()
    // Une mise à jour venue du parent n'est pas renvoyée comme une saisie.
    expect(onChange).not.toHaveBeenCalled()
  })
})
