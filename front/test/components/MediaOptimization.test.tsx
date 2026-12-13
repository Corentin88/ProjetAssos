import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Déclinaisons d'images (srcset), attente de la bannière d'accueil et lecteur PDF différé.

type Pending = { url: string; resolve: (response: Response) => void; reject: () => void }
let pending: Pending[] = []
const fetchMock = vi.fn((input: string | URL | Request) => new Promise<Response>((resolve, reject) => {
  pending.push({ url: String(input), resolve, reject: () => reject(new TypeError('Hors réseau')) })
}))

async function respond(fragment: string, response: Response) {
  const index = pending.findIndex(request => request.url.includes(fragment))
  if (index < 0) throw new Error(`Aucune requête en attente pour ${fragment} : ${pending.map(p => p.url).join(', ')}`)
  const [request] = pending.splice(index, 1)
  await act(async () => { request.resolve(response) })
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** Observateur d'intersection piloté par le test. */
class Observer {
  static instances: Observer[] = []
  constructor(readonly callback: IntersectionObserverCallback) { Observer.instances.push(this) }
  observe() {}
  disconnect() {}
  enter() { this.callback([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver) }
}

beforeEach(() => {
  pending = []
  Observer.instances = []
  vi.resetModules()
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('IntersectionObserver', Observer)
  URL.createObjectURL = vi.fn(() => 'blob:page')
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockClear()
})

const id = '7de45be8-4e78-4e07-a088-51a2830624e2'
const file = `/media/${id}?v=17`

describe('Déclinaisons des images publiques', () => {
  it('propose les déclinaisons plus étroites qu’un grand original, puis l’original, avec la taille affichée', async () => {
    const { responsiveImage } = await import('../../src/lib/assets')
    const image = responsiveImage({ file, largeur: 1600 }, '100vw')
    const candidates = image.srcSet!.split(', ').map(candidate => candidate.replace(/^.*\/api\/v1/, ''))
    expect(candidates).toEqual([
      `/media/${id}/variants/360?v=17 360w`, `/media/${id}/variants/768?v=17 768w`,
      `/media/${id}/variants/1200?v=17 1200w`, `/media/${id}?v=17 1600w`,
    ])
    expect(image.sizes).toBe('100vw')
    expect(image.src).toMatch(new RegExp(`/media/${id}\\?v=17$`))
  })

  it('n’agrandit jamais : une image plus étroite est proposée à sa largeur réelle, réencodée en WebP', async () => {
    const { responsiveImage } = await import('../../src/lib/assets')
    const candidates = (largeur: number) => responsiveImage({ file, largeur }, '100vw').srcSet!.split(', ')
      .map(candidate => candidate.replace(/^.*\/media\/[^/?]+/, ''))
    expect(candidates(800)).toEqual(['/variants/360?v=17 360w', '/variants/768?v=17 768w', '/variants/1200?v=17 800w'])
    expect(candidates(300)).toEqual(['/variants/360?v=17 300w'])
    expect(candidates(1200)).toEqual(['/variants/360?v=17 360w', '/variants/768?v=17 768w', '/variants/1200?v=17 1200w'])
  })

  it('garde l’original seul pour une image animée, de dimensions inconnues ou de l’administration', async () => {
    const { responsiveImage } = await import('../../src/lib/assets')
    for (const media of [{ file, largeur: 1600, animated: true }, { file, largeur: 0 },
      { file: `/admin/content/media/${id}/file?v=17`, largeur: 1600 }])
      expect(responsiveImage(media, '100vw').srcSet).toBeUndefined()
  })
})

describe('Bannière de l’accueil', () => {
  async function gate() {
    const { ContentGate } = await import('../../src/components/content/ContentGate')
    render(<ContentGate resources={['/content/home']} optional={['/home-banner']}><p>Accueil affiché</p></ContentGate>)
    await respond('/content/site', json({ categories: [], tags: [], usedCategoryIds: [], years: [], defaultArticleCoverId: null, medias: [] }))
    await respond('/content/home', json({ recents: [], carrousel: [], featuredSeconds: 8, medias: [] }))
  }

  it('est attendue avant le premier affichage : sa photographie ne décale pas la page', async () => {
    await gate()
    expect(screen.queryByText('Accueil affiché')).toBeNull()
    await respond('/home-banner', json({ banner: null }))
    expect(screen.getByText('Accueil affiché')).toBeTruthy()
  })

  it('son échec n’empêche pas l’affichage de l’accueil (bannière par défaut)', async () => {
    await gate()
    await respond('/home-banner', json({}, 503))
    expect(screen.getByText('Accueil affiché')).toBeTruthy()
    expect(screen.queryByText('Contenus indisponibles')).toBeNull()
  })
})

describe('Fond des images affichées en entier', () => {
  it('prolonge un bord opaque et homogène et conserve le thème si le bord est irrégulier ou l’image transparente', async () => {
    const { imageEdgeBackground } = await import('../../src/lib/imageEdgeBackground')
    const image = new Image()
    Object.defineProperties(image, { naturalWidth: { value: 120 }, naturalHeight: { value: 240 } })
    const pixels = Uint8ClampedArray.from(Array.from({ length: 256 }, () => [28, 62, 94, 255]).flat())
    const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
      save: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      restore: vi.fn(),
      getImageData: () => ({ data: pixels }),
    } as unknown as CanvasRenderingContext2D)
    try {
      expect(imageEdgeBackground(image)).toBe('rgb(28, 62, 94)')
      const centerAlpha = (16 * 8 + 8) * 4 + 3
      pixels[centerAlpha] = 0
      expect(imageEdgeBackground(image)).toBeUndefined()
      pixels[centerAlpha] = 255
      for (let x = 0; x < 16; x++) pixels.set([230, 160, 30, 255], x * 4)
      expect(imageEdgeBackground(image)).toBeUndefined()
    } finally {
      context.mockRestore()
    }
  })
})

describe('Lecteur PDF intégré', () => {
  const path = '/articles/a/blocks/b/pdf'
  async function reader() {
    const { PdfReader } = await import('../../src/components/content/PdfReader')
    render(<PdfReader title="Programme" path={path} secure={false} />)
  }

  it('ne demande rien tant que le lecteur est loin de l’écran', async () => {
    await reader()
    expect(fetchMock).not.toHaveBeenCalled()
    // Place d'une page réservée dès l'affichage, sans attendre le réseau.
    expect(screen.getByText('Chargement de la page…').parentElement!.className).toMatch(/aspect-\[1\/1\.4142\]/)
  })

  it('à l’approche, demande en parallèle le nombre de pages et la première page, puis affiche la page WebP', async () => {
    await reader()
    await act(async () => { Observer.instances.at(-1)!.enter() })
    expect(pending.map(request => request.url.replace(/^.*\/api\/v1/, '')).sort())
      .toEqual([`${path}/info`, `${path}/page?page=1`])
    await respond('/page?page=1', new Response('webp', { headers: { 'Content-Type': 'image/webp' } }))
    await respond('/info', json({ pages: 3 }))
    expect(screen.getByRole('img', { name: 'Programme — page 1 sur 3' }).getAttribute('src')).toBe('blob:page')
    expect(screen.getByText('Page 1 sur 3')).toBeTruthy()
  })
})
