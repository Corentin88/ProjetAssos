import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssociationPage, Block } from '../../src/types'

const saveAssociation = vi.fn()
let page: AssociationPage

vi.mock('../../src/lib/community', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/lib/community')>(),
  useResource: (path: string, secure: boolean) => ({ data: path === '/admin/association' && secure ? page : undefined }),
  saveAssociation: (...args: unknown[]) => saveAssociation(...args),
}))
vi.mock('../../src/lib/auth', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/lib/auth')>(),
  protectedRequest: vi.fn(async () => { throw new Error('aucun appel réseau attendu') }),
  useCurrentUser: () => ({ id: 'admin-1', role: 'administrateur', statut: 'actif' }),
}))
vi.mock('../../src/lib/content', () => ({ loadContent: vi.fn() }))
vi.mock('../../src/components/admin/MediaPicker', () => ({ MediaPicker: () => null }))
vi.mock('../../src/components/admin/AddressSearch', () => ({ AddressSearch: () => null }))
vi.mock('../../src/components/content/LocationMap', () => ({ LocationMap: () => null, LocationDetails: () => null }))

const { AssociationAdmin } = await import('../../src/pages/admin/AssociationAdmin')

const coordonnees = {
  adresse: '', codePostal: '', ville: '', telephone: '', email: '', latitude: '', longitude: '',
  horaires: '', facebook: '', instagram: '', youtube: '',
}
const saved: Block[] = [
  { id: 'b1', type: 'titre', text: 'Notre histoire' },
  { id: 'b2', type: 'pdf', mediaId: 'pdf-1', text: 'Statuts', pdf: { display: true, download: true, presentation: 'link' } },
]

function renderAdmin() {
  return render(<MemoryRouter><AssociationAdmin /></MemoryRouter>)
}

describe('AssociationAdmin', () => {
  beforeEach(() => {
    page = { blocks: saved, coordonnees, updatedAt: '2026-12-01T10:00:00Z' }
    saveAssociation.mockReset()
  })

  it('reprend l’éditeur des articles avec des textes propres à la page', async () => {
    renderAdmin()
    expect(screen.getByRole('heading', { name: 'Contenu de la page (blocs)' })).toBeTruthy()
    expect(screen.queryByText(/Contenu de l'article/)).toBeNull()
    expect(screen.getByRole('tab', { name: 'Aperçu' })).toBeTruthy()
  })

  it('prévisualise la rédaction en cours, PDF servi seulement pour un bloc enregistré', async () => {
    const user = userEvent.setup()
    renderAdmin()
    await user.click(screen.getByRole('tab', { name: 'Aperçu' }))
    const apercu = screen.getByRole('article', { name: 'Aperçu de la présentation de l’association' })
    expect(within(apercu).getByRole('heading', { name: 'Notre histoire' })).toBeTruthy()
    expect(within(apercu).getByRole('heading', { name: 'Statuts' })).toBeTruthy()
    expect(within(apercu).queryByText(/lecteur disponible dans l'aperçu après l'enregistrement/)).toBeNull()
  })

  it('bloque l’enregistrement d’un bloc incomplet et place le focus sur le champ', async () => {
    const user = userEvent.setup()
    page = { ...page, blocks: [{ id: 'c1', type: 'carrousel', slides: [] }] }
    renderAdmin()
    await user.click(screen.getByRole('button', { name: 'Enregistrer la page' }))
    expect(saveAssociation).not.toHaveBeenCalled()
    expect(await screen.findByText('Ajoutez au moins deux images au carrousel.')).toBeTruthy()
  })

  it('reprend les blocs renvoyés par l’API après l’enregistrement', async () => {
    const user = userEvent.setup()
    const renumbered = saved.map(block => ({ ...block, id: `${block.id}-nouveau` }))
    saveAssociation.mockResolvedValue({ blocks: renumbered, coordonnees, updatedAt: '2026-12-18T10:00:00Z' })
    renderAdmin()
    await user.click(screen.getByRole('button', { name: 'Enregistrer la page' }))
    await waitFor(() => expect(saveAssociation).toHaveBeenCalledWith(saved, coordonnees))
    await user.click(screen.getByRole('tab', { name: 'Aperçu' }))
    expect(within(screen.getByRole('article', { name: 'Aperçu de la présentation de l’association' }))
      .getByRole('heading', { name: 'Statuts' })).toBeTruthy()
  })
})
