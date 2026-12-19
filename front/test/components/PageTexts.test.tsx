import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdminPageTexts, PageTexts } from '../../src/lib/pageTexts'

// Textes de présentation administrables : formulaire d'administration et affichage public.
const protectedRequest = vi.fn()
const refresh = vi.fn()
let admin: AdminPageTexts<'CONTACT'>
let pageTexts: PageTexts

vi.mock('../../src/lib/community', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/lib/community')>(),
  useResource: (path: string, secure: boolean) => ({
    data: path === '/admin/page-texts/CONTACT' && secure ? admin : undefined, refresh,
  }),
}))
vi.mock('../../src/lib/auth', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/lib/auth')>(),
  protectedRequest: (...args: unknown[]) => protectedRequest(...args),
  useCurrentUser: () => null,
}))
vi.mock('../../src/lib/publicContent', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/lib/publicContent')>(),
  usePublicResource: () => ({ data: { pageTexts }, error: false, loading: false, retry: () => {} }),
  invalidatePublicContent: vi.fn(),
}))

const { ApiError } = await import('../../src/lib/auth')
const { PageTextsForm } = await import('../../src/components/admin/PageTextsForm')
const { Contact, AssociationPage } = await import('../../src/pages/public/Contact')

const origine = {
  title: 'Contact',
  introduction: 'Une question sur l’adhésion, une activité ou la salle polyvalente ? Écrivez à l’association.',
  formTitle: 'Formulaire de contact',
  coordinatesTitle: 'Nos coordonnées',
}
const fields = [
  { key: 'title', fallback: origine.title, max: 80, multiline: false, required: true },
  { key: 'introduction', fallback: origine.introduction, max: 400, multiline: true, required: false },
  { key: 'formTitle', fallback: origine.formTitle, max: 80, multiline: false, required: true },
  { key: 'coordinatesTitle', fallback: origine.coordinatesTitle, max: 80, multiline: false, required: true },
] as AdminPageTexts<'CONTACT'>['fields']

function renderForm() {
  return render(<PageTextsForm page="CONTACT" titre="Présentation de la page Contact" description="Textes de la page."
    labels={{
      title: { label: 'Titre de la page' }, introduction: { label: 'Introduction' },
      formTitle: { label: 'Titre du formulaire' }, coordinatesTitle: { label: 'Titre de l’encadré des coordonnées' },
    }} />)
}

describe('Formulaire des textes d’une page', () => {
  beforeEach(() => {
    admin = { page: 'CONTACT', texts: origine, revision: 'r1', customized: false, updatedAt: null, fields }
    protectedRequest.mockReset()
    refresh.mockReset()
  })

  it('affiche les textes, leur limite et le texte d’origine, puis enregistre avec la révision lue', async () => {
    const user = userEvent.setup()
    renderForm()
    const titre = screen.getByRole('textbox', { name: /Titre de la page/ })
    expect(titre.getAttribute('maxlength')).toBe('80')
    expect(screen.getByText(/80 caractères au maximum\. Texte d’origine : « Contact »/)).toBeTruthy()
    expect((screen.getByRole('button', { name: /Rétablir les textes d’origine/ }) as HTMLButtonElement).disabled).toBe(true)
    await user.clear(titre)
    await user.type(titre, 'Écrivez-nous 🎨')
    const saved = { ...admin, texts: { ...origine, title: 'Écrivez-nous 🎨' }, revision: 'r2', customized: true, updatedAt: '2026-12-19T10:00:00Z' }
    protectedRequest.mockResolvedValue(saved)
    await user.click(screen.getByRole('button', { name: /Enregistrer les textes/ }))
    expect(protectedRequest).toHaveBeenCalledWith('/admin/page-texts/CONTACT', 'PUT',
      { texts: { ...origine, title: 'Écrivez-nous 🎨' }, expectedRevision: 'r1' })
    // La réponse devient la nouvelle base : la restauration est proposée.
    await waitFor(() => expect((screen.getByRole('button', { name: /Rétablir les textes d’origine/ }) as HTMLButtonElement).disabled).toBe(false))
  })

  it('refuse un titre vide et place le focus sur le champ', async () => {
    const user = userEvent.setup()
    renderForm()
    const titre = screen.getByRole('textbox', { name: /Titre du formulaire/ })
    await user.clear(titre)
    await user.click(screen.getByRole('button', { name: /Enregistrer les textes/ }))
    expect(protectedRequest).not.toHaveBeenCalled()
    expect(screen.getByText('Saisissez ce titre : il ne peut pas rester vide.')).toBeTruthy()
    expect(document.activeElement).toBe(titre)
  })

  it('signale une modification concurrente et propose de recharger les textes', async () => {
    const user = userEvent.setup()
    protectedRequest.mockRejectedValue(new ApiError(409, 'Opération incompatible avec l’état actuel.'))
    renderForm()
    await user.click(screen.getByRole('button', { name: /Enregistrer les textes/ }))
    expect(await screen.findByText(/Un autre administrateur a enregistré ces textes/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Recharger les textes' }))
    expect(refresh).toHaveBeenCalled()
  })

  it('rétablit les textes d’origine après confirmation', async () => {
    const user = userEvent.setup()
    admin = { ...admin, texts: { ...origine, title: 'Écrivez-nous' }, revision: 'r3', customized: true, updatedAt: '2026-12-19T10:00:00Z' }
    protectedRequest.mockResolvedValue({ ...admin, texts: origine, revision: 'r1', customized: false, updatedAt: null })
    renderForm()
    await user.click(screen.getByRole('button', { name: /Rétablir les textes d’origine/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Rétablir les textes d’origine ?' })
    expect(protectedRequest).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Rétablir les textes' }))
    expect(protectedRequest).toHaveBeenCalledWith('/admin/page-texts/CONTACT?expectedRevision=r3', 'DELETE')
    await waitFor(() => expect((screen.getByRole('textbox', { name: /Titre de la page/ }) as HTMLInputElement).value).toBe('Contact'))
  })
})

describe('Pages publiques', () => {
  beforeEach(() => {
    pageTexts = {
      HOME: { featuredTitle: 'À la une', recentTitle: 'Les dernières actualités', associationTitle: 'L’association', associationText: '' },
      NEWS: { title: 'Actualités', introduction: '' },
      ASSOCIATION: { title: 'Qui sommes-nous ?', introduction: 'Depuis 1975.\nAu cœur du village.', coordinatesTitle: 'Nous trouver' },
      CONTACT: { title: '<img src=x onerror=alert(1)>', introduction: '', formTitle: 'Votre message', coordinatesTitle: 'Adresse' },
    }
  })

  it('affiche les textes de la page Contact comme du texte, sans interpréter le HTML', () => {
    render(<MemoryRouter><Contact /></MemoryRouter>)
    expect(screen.getByRole('heading', { level: 1, name: '<img src=x onerror=alert(1)>' })).toBeTruthy()
    expect(document.querySelector('img[src="x"]')).toBeNull()
    expect(screen.getByRole('heading', { level: 2, name: 'Votre message' })).toBeTruthy()
    // Introduction vide : aucun paragraphe vide sous le titre.
    expect(screen.queryByText(/Une question sur l’adhésion/)).toBeNull()
  })

  it('affiche le titre et l’introduction de la page Association en conservant les sauts de ligne', () => {
    render(<MemoryRouter><AssociationPage /></MemoryRouter>)
    expect(screen.getByRole('heading', { level: 1, name: 'Qui sommes-nous ?' })).toBeTruthy()
    const introduction = screen.getByText(/Depuis 1975\./)
    expect(introduction.textContent).toBe('Depuis 1975.\nAu cœur du village.')
    expect(introduction.className).toContain('whitespace-pre-line')
  })
})
