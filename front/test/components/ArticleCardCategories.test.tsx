import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Category } from '../../src/types'
import type { ArticleSummary } from '../../src/lib/publicContent'
import { publicContent } from '../../src/lib/contentStore'
import { ArticleCard } from '../../src/components/content/ArticleCard'

// Cartes d'articles : première catégorie affichée, catégories suivantes dans un badge « +N » consultable.
const category = (id: string, nom: string): Category =>
  ({ id, nom, slug: nom.toLowerCase(), navigationGroup: 'SECTIONS', displayOrder: 0, visual: null })
const categories = [category('c1', 'Randonnées'), category('c2', 'Patrimoine'), category('c3', 'Sorties'), category('c4', 'Vie du club')]

const article = (categorieIds: string[]): ArticleSummary => ({
  id: 'a1', slug: 'article-test', titre: 'Article de test', auteurId: '', auteurLabel: 'Alice',
  createdAt: '2024-01-01T10:00:00.000Z', publishedAt: '2024-01-02T10:00:00.000Z', coverMediaId: null, firstImageMediaId: null,
  extrait: 'Extrait', categorieIds, tagIds: [], positionCarrousel: null,
})

function Location() {
  const location = useLocation()
  return <p data-testid="emplacement">{location.pathname}{location.search}</p>
}

function renderCard(categorieIds: string[]) {
  return render(<MemoryRouter initialEntries={['/actualites']}>
    <Routes><Route path="*" element={<><ArticleCard article={article(categorieIds)} decorationIndex={0} /><Location /></>} /></Routes>
  </MemoryRouter>)
}

const emplacement = () => screen.getByTestId('emplacement').textContent

describe('Catégories des cartes d’articles', () => {
  beforeEach(() => { publicContent.categories = categories })
  afterEach(() => { publicContent.categories = [] })

  it('une seule catégorie : badge actuel, sans compteur', () => {
    renderCard(['c1'])
    expect(screen.getByRole('link', { name: /^Randonnées/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /autres? catégories?/i })).toBeNull()
  })

  it('plusieurs catégories : première catégorie dans l’ordre reçu et compteur exact', () => {
    renderCard(['c2', 'c1', 'c4'])
    expect(screen.getByRole('link', { name: /^Patrimoine/ })).toBeTruthy()
    const badge = screen.getByRole('button', { name: '2 autres catégories' })
    expect(badge.textContent).toContain('+2')
    expect(badge.getAttribute('aria-expanded')).toBe('false')
    // Une catégorie inconnue n'est pas comptée.
    renderCard(['c3', 'inconnue', 'c1'])
    expect(screen.getByRole('button', { name: 'Une autre catégorie' }).textContent).toContain('+1')
  })

  it('au clavier : ouverture, liste des noms, fermeture par Échap avec retour du focus', async () => {
    const user = userEvent.setup()
    renderCard(['c1', 'c2', 'c3'])
    const badge = screen.getByRole('button', { name: '2 autres catégories' })
    badge.focus()
    await user.keyboard('{Enter}')
    expect(badge.getAttribute('aria-expanded')).toBe('true')
    const list = screen.getByRole('list', { name: 'Autres catégories de l’article' })
    expect(within(list).getAllByRole('link').map(link => link.textContent)).toEqual([
      'Patrimoine — filtrer les actualités par cette catégorie', 'Sorties — filtrer les actualités par cette catégorie',
    ])
    await user.tab()
    expect(document.activeElement).toBe(within(list).getAllByRole('link')[0])
    await user.keyboard('{Escape}')
    expect(badge.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(badge)
    // L'article n'a pas été ouvert.
    expect(emplacement()).toBe('/actualites')
  })

  it('au toucher et à la souris : ouverture sans navigation, fermeture par un clic extérieur', async () => {
    const user = userEvent.setup()
    renderCard(['c1', 'c2'])
    const badge = screen.getByRole('button', { name: 'Une autre catégorie' })
    await user.click(badge)
    expect(badge.getAttribute('aria-expanded')).toBe('true')
    expect(emplacement()).toBe('/actualites')
    fireEvent.pointerDown(document.body)
    expect(badge.getAttribute('aria-expanded')).toBe('false')
    // Survol à la souris : ouverture, puis fermeture en quittant le badge.
    fireEvent.pointerEnter(badge.parentElement!, { pointerType: 'mouse' })
    expect(badge.getAttribute('aria-expanded')).toBe('true')
    fireEvent.pointerLeave(badge.parentElement!, { pointerType: 'mouse' })
    expect(badge.getAttribute('aria-expanded')).toBe('false')
  })

  it('une catégorie supplémentaire applique le filtre de la liste, sans ouvrir l’article', async () => {
    const user = userEvent.setup()
    renderCard(['c1', 'c2'])
    await user.click(screen.getByRole('button', { name: 'Une autre catégorie' }))
    await user.click(screen.getByRole('link', { name: /^Patrimoine/ }))
    expect(emplacement()).toBe('/actualites?cat=c2')
  })
})
