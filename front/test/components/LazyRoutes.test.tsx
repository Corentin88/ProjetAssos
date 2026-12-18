import { act, fireEvent, render, screen } from '@testing-library/react'
import { lazy, Suspense } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Pages chargées à la demande. Chaque route doit toujours afficher sa page (ou la redirection
// prévue par les gardes), avec un état de chargement accessible. Un module introuvable (fenêtre restée sur un
// build précédent) aboutit à un écran de récupération, jamais à une page blanche ni à un rechargement imposé.

const pageTexts = {
  HOME: { featuredTitle: 'À la une', recentTitle: 'Les dernières actualités', associationTitle: 'L’association', associationText: '' },
  NEWS: { title: 'Actualités', introduction: '' },
  ASSOCIATION: { title: 'L’association', introduction: '', coordinatesTitle: 'Nos coordonnées' },
  CONTACT: { title: 'Contact', introduction: '', formTitle: 'Formulaire de contact', coordinatesTitle: 'Nos coordonnées' },
}
const site = { categories: [], tags: [], usedCategoryIds: [], years: [], defaultArticleCoverId: null, pageTexts, medias: [] }
/** Contact et Association attendent d'abord les données communes (textes de la page), puis leur code. */
const loadingStates = ['Chargement de la page…', 'Chargement des contenus…']

/** API factice : aucune session ouverte ; contenus publics vides. */
function respond(input: RequestInfo | URL) {
  const url = String(input)
  const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))
  if (url.includes('/auth/')) return json({ message: 'Non authentifié' }, 401)
  if (url.includes('/content/site')) return json(site)
  if (url.endsWith('/association')) return json({ blocks: [], updatedAt: null, coordonnees: {
    adresse: '', codePostal: '', ville: '', telephone: '', email: '', latitude: '', longitude: '',
    horaires: '', facebook: '', instagram: '', youtube: '' } })
  return json({})
}

beforeEach(() => {
  vi.resetModules()
  vi.stubGlobal('fetch', vi.fn(respond))
  // jsdom n'implémente pas ResizeObserver (hauteur de l'en-tête mesurée par PublicLayout).
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(() => {
  vi.doUnmock('../../src/lib/auth')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function renderApp(path: string) {
  const { default: App } = await import('../../src/App')
  const { AffichageProvider } = await import('../../src/components/layout/Affichage')
  return render(<MemoryRouter initialEntries={[path]}><AffichageProvider><App /></AffichageProvider></MemoryRouter>)
}

describe('Routes chargées à la demande', () => {
  it.each([
    ['/mentions-legales', 'Mentions légales'],
    ['/confidentialite', 'Politique de confidentialité'],
    ['/accessibilite', 'Accessibilité'],
    ['/connexion', 'Connexion'],
    ['/inscription', 'Créer mon compte'],
    ['/mot-de-passe-oublie', 'Mot de passe oublié'],
    ['/contact', 'Contact'],
    ['/association', 'L’association'],
  ])('%s affiche sa page après un état de chargement accessible', async (path, title) => {
    await renderApp(path)
    expect(screen.getAllByRole('status').some(status => loadingStates.includes(status.textContent ?? ''))).toBe(true)
    expect(await screen.findByRole('heading', { level: 1, name: title }, { timeout: 5000 })).toBeTruthy()
  })

  it.each(['/mon-compte/securite', '/admin/articles'])('%s sans session redirige vers la connexion', async path => {
    await renderApp(path)
    expect(await screen.findByRole('heading', { level: 1, name: 'Connexion' }, { timeout: 5000 })).toBeTruthy()
  })

})

describe('Module d’un build précédent introuvable', () => {
  const failure = new TypeError('Failed to fetch dynamically imported module: https://asso.test/assets/Dashboard-ABCD1234.js')

  // Page affichée : le module introuvable, jusqu'au retour à la page précédente (l'éditeur, déjà chargé).
  let previousPage = false

  async function renderBroken() {
    vi.doMock('../../src/lib/auth', async original => ({ ...await original<object>(), useCurrentUser: () => ({ id: 'admin-1' }) }))
    const { ErreurBoundary } = await import('../../src/components/ErreurBoundary')
    const recovery = await import('../../src/lib/editor-recovery')
    const Broken = lazy(() => Promise.reject(failure))
    const Page = () => previousPage ? <h1>Éditeur d’article</h1> : <Broken />
    previousPage = false
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(<MemoryRouter><ErreurBoundary><Suspense fallback={null}><Page /></Suspense></ErreurBoundary></MemoryRouter>)
    expect(await screen.findByRole('heading', { level: 1, name: 'Cette page n’est plus disponible dans la version ouverte' })).toBeTruthy()
    return recovery
  }

  it('propose un rechargement confirmé, jamais automatique', async () => {
    const confirm = vi.fn(() => false)
    vi.stubGlobal('confirm', confirm)
    await renderBroken()
    fireEvent.click(screen.getByRole('button', { name: 'Recharger la page' }))
    expect(confirm).toHaveBeenCalledOnce()
  })

  it('refuse le rechargement tant que des modifications d’article sont en attente et permet d’y revenir', async () => {
    const { restrictRecovery, storeRecovery } = await import('../../src/lib/editor-recovery')
    restrictRecovery('admin-1', true)
    storeRecovery({ owner: 'admin-1', articleKey: 'a-1', draftId: 'd-1', fields: {} as never, media: [] })
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => { previousPage = true })
    await renderBroken()
    expect(screen.getByText(/modifications d’article non enregistrées/)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Recharger la page' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Page précédente' }))
    expect(back).toHaveBeenCalledOnce()
    // Le retour arrière déclenche hashchange : l'écran de récupération laisse place à l'application.
    await act(async () => { window.dispatchEvent(new Event('hashchange')) })
    expect(screen.getByRole('heading', { level: 1, name: 'Éditeur d’article' })).toBeTruthy()
  })
})
