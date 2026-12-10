import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Contenu public découpé : cache par ressource, revalidation, ordre des réponses et recherche différée.
// Le cache est un état de module : chaque test importe une copie neuve des modules.

type Pending = { url: string; resolve: (body: unknown, status?: number) => void; reject: () => void }
let pending: Pending[] = []
const fetchMock = vi.fn((input: string) => new Promise<Response>((resolve, reject) => {
  pending.push({
    url: input,
    resolve: (body, status = 200) => resolve(new Response(JSON.stringify(body), { status })),
    reject: () => reject(new TypeError('Hors réseau')),
  })
}))

/** Répond à la plus ancienne requête en attente dont l’URL contient `fragment`. */
async function answer(fragment: string, body: unknown, status?: number) {
  const index = pending.findIndex(request => request.url.includes(fragment))
  if (index < 0) throw new Error(`Aucune requête en attente pour ${fragment} : ${pending.map(p => p.url).join(', ')}`)
  const [request] = pending.splice(index, 1)
  await act(async () => { request.resolve(body, status) })
}

async function fail(fragment: string) {
  const index = pending.findIndex(request => request.url.includes(fragment))
  const [request] = pending.splice(index, 1)
  await act(async () => { request.reject() })
}

const site = { categories: [], tags: [], usedCategoryIds: [], years: ['2024'], defaultArticleCoverId: null, medias: [] }
const summary = (id: string, titre: string) => ({
  id, slug: `slug-${id}`, titre, auteurId: '', auteurLabel: 'Alice', createdAt: '2024-01-01T10:00:00.000Z',
  publishedAt: '2024-01-02T10:00:00.000Z', coverMediaId: null, firstImageMediaId: null, extrait: `Extrait ${titre}`,
  categorieIds: [], tagIds: [], positionCarrousel: null,
})
const listPage = (titres: string[], total = titres.length, page = 1) => ({
  articles: titres.map((titre, index) => summary(`${page}-${index}`, titre)), total, page, pages: Math.ceil(total / 12), limit: 12, medias: [],
})

beforeEach(() => {
  pending = []
  vi.resetModules()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Cache des ressources publiques', () => {
  it('partage une requête en cours et ne relit une ressource qu’après 15 s', async () => {
    const { loadPublic } = await import('../../src/lib/publicContent')
    const first = loadPublic('/content/home')
    const second = loadPublic('/content/home')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await answer('/content/home', { recents: [], carrousel: [], featuredSeconds: 8, medias: [] })
    await Promise.all([first, second])
    await loadPublic('/content/home')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 16_000)
    void loadPublic('/content/home')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('une réponse ancienne ne remplace jamais la ressource demandée ensuite', async () => {
    const { usePublicResource } = await import('../../src/lib/publicContent')
    function Lecteur({ path }: { path: string }) {
      const { data } = usePublicResource<{ nom: string }>(path)
      return <p>{data?.nom ?? 'attente'}</p>
    }
    const view = render(<Lecteur path="/content/articles?q=a" />)
    view.rerender(<Lecteur path="/content/articles?q=ab" />)
    await answer('q=ab', { nom: 'récent' })
    await answer('q=a', { nom: 'ancien' })
    expect(screen.getByText('récent')).toBeTruthy()
    expect(screen.queryByText('ancien')).toBeNull()
  })

  it('un 404 retire l’article, un échec transitoire conserve la dernière réponse', async () => {
    const { loadPublic, usePublicResource } = await import('../../src/lib/publicContent')
    function Lecteur() {
      const { data, error, status } = usePublicResource<{ nom: string }>('/content/articles/un-article')
      return <p>{data?.nom ?? (status === 404 ? 'introuvable' : error ? 'erreur' : 'attente')}</p>
    }
    render(<Lecteur />)
    await answer('un-article', { nom: 'Article publié' })
    await act(async () => { void loadPublic('/content/articles/un-article', true) })
    await fail('un-article')
    expect(screen.getByText('Article publié')).toBeTruthy()
    await act(async () => { void loadPublic('/content/articles/un-article', true) })
    await answer('un-article', { message: 'Not Found' }, 404)
    expect(screen.getByText('introuvable')).toBeTruthy()
  })

  it('l’invalidation abandonne une réponse en cours et relit les ressources affichées', async () => {
    const { invalidatePublicContent, usePublicResource } = await import('../../src/lib/publicContent')
    function Lecteur() {
      return <p>{usePublicResource<{ nom: string }>('/content/home').data?.nom ?? 'attente'}</p>
    }
    render(<Lecteur />)
    act(() => invalidatePublicContent())
    expect(pending.map(request => request.url)).toEqual(['/api/v1/content/home', '/api/v1/content/home'].map(url => expect.stringContaining(url.slice(7))))
    await answer('/content/home', { nom: 'avant écriture' })
    expect(screen.getByText('attente')).toBeTruthy()
    await answer('/content/home', { nom: 'après écriture' })
    expect(screen.getByText('après écriture')).toBeTruthy()
  })

  it('enregistre les médias d’une réponse avant de l’exposer', async () => {
    const { loadPublic } = await import('../../src/lib/publicContent')
    const { getMedia } = await import('../../src/lib/selectors')
    const task = loadPublic('/content/articles/photo')
    await answer('photo', { article: {}, medias: [{ id: 'media-1', file: 'a.webp', alt: 'Photo' }] })
    await task
    expect(getMedia('media-1')?.alt).toBe('Photo')
  })

  it('normalise les critères de la liste et omet les valeurs par défaut', async () => {
    const { articlesListPath } = await import('../../src/lib/publicContent')
    expect(articlesListPath(new URLSearchParams(''))).toBe('/content/articles')
    expect(articlesListPath(new URLSearchParams('q=%20%20&tri=date&ordre=decroissant&page=1&avancee=1&groupe=sections')))
      .toBe('/content/articles')
    expect(articlesListPath(new URLSearchParams('categorie=c1&q=%20For%C3%AAt%20&du=2024-02-30&au=2024-03-01&tri=titre&ordre=croissant&page=3')))
      .toBe('/content/articles?q=For%C3%AAt&au=2024-03-01&cat=c1&tri=titre&ordre=croissant&page=3')
  })
})

describe('Limite de longueur de la recherche (255, comme l’API)', () => {
  it('borne le texte sans couper un caractère sur deux unités UTF-16, sans toucher aux recherches courtes', async () => {
    const { articlesListPath, borneRecherche } = await import('../../src/lib/publicContent')
    expect(borneRecherche('Forêt de l’Écluse')).toBe('Forêt de l’Écluse')
    expect(borneRecherche('é'.repeat(300))).toBe('é'.repeat(255))
    // 254 unités puis un emoji (2 unités) : l'emoji, qui ne tient pas entier, est retiré.
    expect(borneRecherche('a'.repeat(254) + '🌲🌲')).toBe('a'.repeat(254))
    const q = new URLSearchParams(articlesListPath(new URLSearchParams({ q: 'Ab'.repeat(200) })).split('?')[1]).get('q')!
    expect(q).toBe('Ab'.repeat(200).slice(0, 255))
  })
})

describe('Liste des actualités', () => {
  async function renderExplorer(entry = '/actualites') {
    const { loadPublic } = await import('../../src/lib/publicContent')
    const { ArticlesExplorer } = await import('../../src/components/content/ArticlesExplorer')
    void loadPublic('/content/site')
    await answer('/content/site', site)
    return render(<MemoryRouter initialEntries={[entry]}><Routes>
      <Route path="/actualites" element={<ArticlesExplorer />} />
    </Routes></MemoryRouter>)
  }
  const listRequests = () => fetchMock.mock.calls.map(([url]) => url).filter(url => url.includes('/content/articles'))

  it('affiche le total et la page calculés par l’API', async () => {
    await renderExplorer('/actualites?page=2')
    await answer('/content/articles?page=2', listPage(['Treizième article'], 13, 2))
    expect(screen.getByText('13 articles trouvés')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Treizième article' })).toBeTruthy()
  })

  it('une saisie rapide n’envoie qu’une recherche et garde les résultats précédents pendant le chargement', async () => {
    await renderExplorer()
    await answer('/content/articles', listPage(['Premier', 'Second']))
    const champ = screen.getByLabelText(/Rechercher dans les articles/)
    for (const value of ['f', 'fo', 'for', 'forê', 'forêt']) fireEvent.change(champ, { target: { value } })
    // Les résultats précédents restent affichés pendant la saisie et la recherche.
    expect(screen.getByRole('link', { name: 'Premier' })).toBeTruthy()
    await waitFor(() => expect(listRequests()).toHaveLength(2), { timeout: 1000 })
    expect(listRequests()[1]).toContain('q=for%C3%AAt')
    expect(screen.getByRole('link', { name: 'Premier' })).toBeTruthy()
    await answer('q=for', listPage(['La forêt']))
    expect(screen.getByRole('link', { name: 'La forêt' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Premier' })).toBeNull()
    expect(listRequests()).toHaveLength(2)
  })

  it('une adresse ou un collage trop long n’envoie jamais plus de 255 caractères', async () => {
    const long = 'forêt '.repeat(60)
    await renderExplorer(`/actualites?q=${encodeURIComponent(long)}`)
    const sent = () => listRequests().map(url => new URLSearchParams(url.split('?')[1] ?? '').get('q') ?? '')
    await answer('/content/articles', listPage([]))
    const champ = screen.getByLabelText(/Rechercher dans les articles/) as HTMLInputElement
    // L'adresse est ramenée au texte réellement recherché.
    await waitFor(() => expect(champ.value).toBe(long.slice(0, 255)))
    expect(champ.maxLength).toBe(255)
    fireEvent.change(champ, { target: { value: 'é'.repeat(400) } })
    expect(champ.value).toBe('é'.repeat(255))
    await waitFor(() => expect(sent().at(-1)).toBe('é'.repeat(255)), { timeout: 1000 })
    expect(sent().every(q => q.length <= 255)).toBe(true)
  })

  it('signale une recherche impossible et permet de réessayer', async () => {
    await renderExplorer('/actualites?q=panne')
    await fail('q=panne')
    expect(screen.getByText('Contenus indisponibles')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    await answer('q=panne', listPage([]))
    expect(screen.getByText('Aucun article ne correspond à votre recherche')).toBeTruthy()
  })
})
