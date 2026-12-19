import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountNewsletter } from '../../src/lib/newsletter'

// Newsletter : formulaire public partagé, page de confirmation et gestion depuis Mon compte.
const request = vi.fn()
const protectedRequest = vi.fn()
const refresh = vi.fn()
let account: AccountNewsletter | undefined

vi.mock('../../src/lib/auth', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/lib/auth')>(),
  request: (...args: unknown[]) => request(...args),
  protectedRequest: (...args: unknown[]) => protectedRequest(...args),
  useCurrentUser: () => null,
}))
vi.mock('../../src/lib/community', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/lib/community')>(),
  useResource: (path: string) => ({ data: path === '/newsletter/me' ? account : undefined, refresh }),
}))

const { ApiError } = await import('../../src/lib/auth')
const { NewsletterSignup } = await import('../../src/components/content/NewsletterSignup')
const { NewsletterConfirmation } = await import('../../src/pages/public/NewsletterConfirmation')
const { NewsletterCompte } = await import('../../src/pages/compte/NewsletterCompte')
const { ToastProvider } = await import('../../src/hooks/useToast')
const { newsletterAvailability } = await import('../../src/lib/newsletter')

// Les points de collecte contiennent un lien vers la politique de confidentialité : routeur requis.
const renderRouted = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>)
const privacyLink = () => screen.getByRole('link', { name: 'Vos données et la newsletter' })

const message = 'Si votre adresse n’est pas déjà abonnée, vous allez recevoir un e-mail pour confirmer votre abonnement.'

describe('Formulaire d’abonnement public', () => {
  beforeEach(() => {
    request.mockReset()
  })

  it('affiche le texte validé et ne demande que l’adresse', () => {
    renderRouted(<NewsletterSignup />)
    expect(screen.getByText('Recevez les nouvelles publications du CAPSC d’Arches directement par e-mail. Désabonnement à tout moment.', { exact: false })).toBeTruthy()
    // Information au moment de la collecte : lien vers la politique, inclus dans le texte d'aide du champ.
    expect(privacyLink().getAttribute('href')).toBe('/confidentialite')
    expect(privacyLink().closest('p')?.id).toBe(screen.getByLabelText('Votre adresse e-mail').getAttribute('aria-describedby'))
    expect(screen.getAllByRole('textbox')).toHaveLength(1)
    expect(screen.getByLabelText('Votre adresse e-mail').getAttribute('autocomplete')).toBe('email')
  })

  it('affiche la version compacte du pied de page, titrée au niveau 3', () => {
    renderRouted(<NewsletterSignup variant="sombre" />)
    expect(screen.getByRole('heading', { level: 3, name: 'Newsletter' })).toBeTruthy()
    expect(screen.getByText('Recevez les nouvelles publications par e-mail. Désabonnement à tout moment.', { exact: false })).toBeTruthy()
    expect(privacyLink().getAttribute('href')).toBe('/confidentialite')
    expect(screen.getByLabelText('Votre adresse e-mail').getAttribute('aria-describedby')).toMatch(/-aide$/)
    expect(screen.getByRole('button', { name: 'M’abonner' })).toBeTruthy()
  })

  it('valide l’adresse côté client sans appeler l’API', async () => {
    renderRouted(<NewsletterSignup />)
    await userEvent.type(screen.getByLabelText('Votre adresse e-mail'), 'pas-une-adresse')
    await userEvent.click(screen.getByRole('button', { name: 'M’abonner' }))
    expect((await screen.findByRole('alert')).textContent).toContain('format')
    expect(screen.getByLabelText('Votre adresse e-mail').getAttribute('aria-invalid')).toBe('true')
    expect(request).not.toHaveBeenCalled()
  })

  it('envoie l’adresse et affiche le message neutre renvoyé par l’API', async () => {
    request.mockResolvedValue(undefined)
    renderRouted(<NewsletterSignup variant="sombre" />)
    await userEvent.type(screen.getByLabelText('Votre adresse e-mail'), '  lou@example.fr ')
    await userEvent.click(screen.getByRole('button', { name: 'M’abonner' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(message))
    expect(request).toHaveBeenCalledWith('/newsletter/subscriptions', 'POST', { email: 'lou@example.fr' })
    expect((screen.getByLabelText('Votre adresse e-mail') as HTMLInputElement).value).toBe('')
  })

  it('signale l’indisponibilité du service sans détail technique', async () => {
    request.mockRejectedValue(new ApiError(503, 'Service indisponible'))
    renderRouted(<NewsletterSignup />)
    await userEvent.type(screen.getByLabelText('Votre adresse e-mail'), 'lou@example.fr')
    await userEvent.click(screen.getByRole('button', { name: 'M’abonner' }))
    expect((await screen.findByRole('alert')).textContent).toBe('L’abonnement est momentanément indisponible. Réessayez plus tard.')
  })
})

describe('Confirmation de l’abonnement', () => {
  const token = 'A'.repeat(43)
  const renderPage = (search: string) => render(
    <MemoryRouter initialEntries={[`/newsletter/confirmer${search}`]}>
      <Routes><Route path="/newsletter/confirmer" element={<NewsletterConfirmation />} /></Routes>
    </MemoryRouter>,
  )

  beforeEach(() => {
    request.mockReset()
  })

  it('exige un clic avant de confirmer', async () => {
    request.mockResolvedValue({ confirmed: true })
    renderPage(`?token=${token}`)
    expect(request).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Confirmer mon abonnement' }))
    expect(await screen.findByText('Abonnement confirmé')).toBeTruthy()
    expect(request).toHaveBeenCalledWith('/newsletter/confirm', 'POST', { token })
  })

  it('refuse un lien mal formé ou expiré', async () => {
    renderPage('?token=court')
    expect(screen.getByText('Lien invalide ou expiré')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('affiche un lien expiré renvoyé par l’API', async () => {
    request.mockRejectedValue(new ApiError(400, 'Requête invalide.'))
    renderPage(`?token=${token}`)
    await userEvent.click(screen.getByRole('button', { name: 'Confirmer mon abonnement' }))
    expect(await screen.findByText('Lien invalide ou expiré')).toBeTruthy()
  })
})

describe('Newsletter dans Mon compte', () => {
  const renderPage = () => renderRouted(<ToastProvider><NewsletterCompte /></ToastProvider>)

  beforeEach(() => {
    protectedRequest.mockReset()
    refresh.mockReset()
  })

  it('propose l’abonnement avec confirmation par e-mail', async () => {
    account = { status: 'NONE', email: 'lou@example.fr', available: true }
    protectedRequest.mockResolvedValue({ status: 'PENDING', email: 'lou@example.fr' })
    renderPage()
    expect(screen.getByText('Non abonné')).toBeTruthy()
    expect(privacyLink().getAttribute('href')).toBe('/confidentialite')
    await userEvent.click(screen.getByRole('button', { name: 'M’abonner' }))
    expect(protectedRequest).toHaveBeenCalledWith('/newsletter/me', 'POST')
  })

  it('affiche l’attente de confirmation et permet d’annuler', async () => {
    account = { status: 'PENDING', email: 'lou@example.fr', available: true }
    protectedRequest.mockResolvedValue({ status: 'NONE', email: 'lou@example.fr' })
    renderPage()
    expect(screen.getByText('Confirmation en attente')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Renvoyer l’e-mail de confirmation' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Annuler la demande' }))
    expect(protectedRequest).toHaveBeenCalledWith('/newsletter/me', 'DELETE')
  })

  it('permet le désabonnement d’un abonné actif', async () => {
    account = { status: 'ACTIVE', email: 'lou@example.fr', available: true }
    protectedRequest.mockResolvedValue({ status: 'UNSUBSCRIBED', email: 'lou@example.fr' })
    renderPage()
    expect(screen.getByText('Abonné')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Me désabonner' }))
    expect(protectedRequest).toHaveBeenCalledWith('/newsletter/me', 'DELETE')
  })

  it('inscriptions fermées : aucune proposition d’abonnement, désabonnement et annulation toujours possibles', () => {
    account = { status: 'NONE', email: 'lou@example.fr', available: false }
    const { unmount } = renderPage()
    expect(screen.getByText('Les inscriptions à la newsletter ne sont pas encore ouvertes.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'M’abonner' })).toBeNull()
    unmount()
    account = { status: 'PENDING', email: 'lou@example.fr', available: false }
    const pending = renderPage()
    expect(screen.queryByRole('button', { name: 'Renvoyer l’e-mail de confirmation' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Annuler la demande' })).toBeTruthy()
    pending.unmount()
    account = { status: 'ACTIVE', email: 'lou@example.fr', available: false }
    renderPage()
    expect(screen.queryByText('Les inscriptions à la newsletter ne sont pas encore ouvertes.')).toBeNull()
    expect(screen.getByRole('button', { name: 'Me désabonner' })).toBeTruthy()
  })
})

describe('Ouverture des inscriptions', () => {
  beforeEach(() => {
    request.mockReset()
  })

  it('lue une seule fois ; une erreur réseau ferme les formulaires puis autorise une nouvelle lecture', async () => {
    request.mockRejectedValueOnce(new Error('réseau'))
    expect(await newsletterAvailability()).toBe(false)
    request.mockResolvedValue({ available: true })
    expect(await newsletterAvailability()).toBe(true)
    expect(await newsletterAvailability()).toBe(true)
    expect(request).toHaveBeenCalledTimes(2)
    expect(request).toHaveBeenCalledWith('/newsletter/availability')
  })
})
