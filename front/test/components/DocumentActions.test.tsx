import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DocumentActions } from '../../src/components/content/DocumentActions'
import { BlockRenderer, BlockView } from '../../src/components/content/BlockRenderer'
import type { Block } from '../../src/types'
import { MemoryRouter } from 'react-router-dom'
import { ApiError, protectedRequest } from '../../src/lib/auth'

// Seule la couche réseau est simulée : statut de conversion et fichier sont fournis par l'API.
vi.mock('../../src/lib/auth', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/lib/auth')>(),
  protectedRequest: vi.fn(),
  useCurrentUser: () => ({ id: 'admin-1' }),
}))
// Le lecteur PDF (pdf.js) n'est pas exercé ici.
vi.mock('../../src/components/content/PdfReader', () => ({ PdfReader: () => <p>Lecteur PDF</p> }))

const request = vi.mocked(protectedRequest)
const pageLimit = 'Ce document dépasse la limite autorisée de 200 pages. Veuillez le raccourcir ou le diviser en plusieurs documents.'

function statusResponse(status: object) {
  request.mockImplementation(async path => {
    if (path.endsWith('/status')) return { originalName: 'compte-rendu.docx', ...status }
    if (path.endsWith('/file')) return new Blob(['contenu'])
    return undefined
  })
}

function renderActions(onRetry?: () => Promise<unknown>) {
  return render(<DocumentActions path="/admin/content/documents/doc-1" title="Compte rendu" extension="docx" onRetry={onRetry} />)
}

describe('DocumentActions', () => {
  beforeEach(() => { request.mockReset() })

  it('document de plus de 200 pages : message dédié, aucune relance, téléchargement conservé', async () => {
    statusResponse({ status: 'FAILED', failure: 'too-many-pages' })
    const onRetry = vi.fn(async () => undefined)
    renderActions(onRetry)

    expect(await screen.findByText(pageLimit)).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('Aperçu impossible')
    expect(screen.getByText('Prévisualisation indisponible')).toBeTruthy()
    // Relancer ne changerait rien au nombre de pages : le bouton n'est pas proposé.
    expect(screen.queryByRole('button', { name: 'Relancer la conversion' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Visualiser Compte rendu' })).toBeNull()

    // L'original reste téléchargeable, sous son nom d'origine.
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    await userEvent.click(screen.getByRole('button', { name: 'Télécharger Compte rendu' }))
    await waitFor(() => expect(request).toHaveBeenCalledWith('/admin/content/documents/doc-1/file', 'GET', undefined, true))
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1))
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('compte-rendu.docx')
    expect(onRetry).not.toHaveBeenCalled()
  })

  it('lecteur public : même cause, libellé neutre sans message d’administration', async () => {
    statusResponse({ status: 'FAILED', failure: 'too-many-pages' })
    renderActions()
    expect(await screen.findByText('Prévisualisation indisponible')).toBeTruthy()
    expect(screen.queryByText(pageLimit)).toBeNull()
    expect(screen.getByRole('button', { name: 'Télécharger Compte rendu' })).toBeTruthy()
  })

  it('incident technique : relance proposée, puis statut relu après la relance', async () => {
    statusResponse({ status: 'FAILED' })
    const onRetry = vi.fn(async () => { statusResponse({ status: 'PENDING' }) })
    renderActions(onRetry)

    const retry = await screen.findByRole('button', { name: 'Relancer la conversion' })
    expect(screen.queryByText(pageLimit)).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    await userEvent.click(retry)
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('Aperçu en attente')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Relancer la conversion' })).toBeNull()
  })

  it('échec de la relance : erreur affichée, document toujours téléchargeable', async () => {
    statusResponse({ status: 'FAILED' })
    renderActions(async () => { throw new ApiError(503, 'Service de conversion indisponible.') })
    await userEvent.click(await screen.findByRole('button', { name: 'Relancer la conversion' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Action impossible')
    expect(alert.textContent).toContain('Service de conversion indisponible.')
    expect(screen.getByRole('button', { name: 'Télécharger Compte rendu' }).hasAttribute('disabled')).toBe(false)
  })

  it('aperçu prêt : bouton Visualiser et lecteur en fenêtre', async () => {
    statusResponse({ status: 'READY' })
    renderActions()
    await userEvent.click(await screen.findByRole('button', { name: 'Visualiser Compte rendu' }))
    expect(screen.getByText('Lecteur PDF')).toBeTruthy()
  })

  it('statut inaccessible : document indisponible sans action', async () => {
    request.mockRejectedValue(new ApiError(404, 'Introuvable.'))
    renderActions()
    expect(await screen.findByText('Document indisponible.')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })
})

// Hiérarchie des titres : le titre du bloc document suit le niveau des autres titres de blocs.
describe('DocumentBlock : niveau du titre', () => {
  const block: Block = {
    id: 'bloc-doc', type: 'document',
    document: { title: 'Comptes rendus', items: [{ mediaId: 'doc-1', name: 'ag.docx', extension: 'docx', sizeBytes: 2048 }] },
  }

  it('article public : h2 directement sous le titre de l’article', () => {
    render(<MemoryRouter><BlockRenderer blocks={[block]} contentPath="/articles/article-1" /></MemoryRouter>)
    expect(screen.getByRole('heading', { name: 'Comptes rendus' }).tagName).toBe('H2')
  })

  it('aperçu d’administration : h3, comme les autres titres de blocs', () => {
    render(<MemoryRouter><BlockView block={block} adminPreview /></MemoryRouter>)
    expect(screen.getByRole('heading', { name: 'Comptes rendus' }).tagName).toBe('H3')
  })
})
