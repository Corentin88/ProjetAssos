import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import type { LibraryDetails, MediaArticleUsage } from '../../src/types'
import { MediaUsage } from '../../src/components/admin/MediaUsage'

// Utilisations d'un média dans la médiathèque : liste structurée, liens vers les éditeurs, dépliage.
const usage = (articles: MediaArticleUsage[], others: Partial<LibraryDetails['usage']> = {}): LibraryDetails['usage'] => ({
  articles, avatars: 0, association: false, trails: 0, ...others,
})
const article = (index: number, extra: Partial<MediaArticleUsage> = {}): MediaArticleUsage => ({
  id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, titre: `Article ${index}`, statut: 'publie',
  versions: ['publiee'], brouillonEnCours: false, ...extra,
})

const renderUsage = (value: LibraryDetails['usage']) => render(<MemoryRouter><MediaUsage usage={value} /></MemoryRouter>)
const articleLinks = () => within(screen.getByRole('region', { name: /^Articles utilisant ce média/ })).getAllByRole('link')

describe('Utilisations d’un média', () => {
  it('sans référence', () => {
    renderUsage(usage([]))
    expect(screen.getByText('Aucune référence détectée')).toBeTruthy()
  })

  it('affiche le total, les cinq premiers articles, puis toute la liste à la demande', async () => {
    const user = userEvent.setup()
    renderUsage(usage(Array.from({ length: 7 }, (_, index) => article(index + 1))))
    expect(screen.getByRole('heading', { name: 'Articles utilisant ce média (7)' })).toBeTruthy()
    expect(articleLinks()).toHaveLength(5)
    const toggle = screen.getByRole('button', { name: 'Voir toutes les utilisations (7)' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    await user.click(toggle)
    expect(articleLinks()).toHaveLength(7)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    await user.click(screen.getByRole('button', { name: 'Réduire la liste' }))
    expect(articleLinks()).toHaveLength(5)
  })

  it('lien vers l’éditeur construit avec l’identifiant, statut et références non modifiables expliqués', () => {
    renderUsage(usage([
      article(1, { titre: 'Sortie / « spéciale » ?', statut: 'brouillon', versions: ['travail'] }),
      article(2, { statut: 'corbeille' }),
      article(3, { brouillonEnCours: true }),
    ]))
    const [first] = articleLinks()
    expect(first.getAttribute('href')).toBe('/admin/articles/00000000-0000-4000-8000-000000000001')
    expect(first.textContent).toContain('Sortie / « spéciale » ?')
    expect(screen.getByText('Brouillon')).toBeTruthy()
    expect(screen.getByText(/Contenu conservé dans la corbeille, non modifiable/)).toBeTruthy()
    expect(screen.getByText(/Présent uniquement dans la version en ligne/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Voir toutes les utilisations/ })).toBeNull()
  })

  it('autres contenus avec leur écran d’administration ; avatars sans lien', () => {
    renderUsage(usage([], { association: true, homeBanner: true, categoryVisuals: ['Randonnées'], avatars: 2 }))
    const others = within(screen.getByRole('region', { name: 'Autres utilisations' }))
    expect(others.getByRole('link', { name: 'Page L’association' }).getAttribute('href')).toBe('/admin/association')
    expect(others.getByRole('link', { name: 'Bannière de la page d’accueil' }).getAttribute('href')).toBe('/admin/accueil')
    expect(others.getByRole('link', { name: 'Visuel de catégorie : Randonnées' }).getAttribute('href')).toBe('/admin/categories')
    expect(others.getByText(/2 avatars de compte/)).toBeTruthy()
    expect(others.getAllByRole('link')).toHaveLength(3)
  })
})
