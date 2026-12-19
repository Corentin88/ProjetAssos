import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NewsletterSettings } from '../../src/lib/newsletter'

// Paramètres d'envoi de la newsletter (administration) : mode, jour, heure de Paris et messages.
const protectedRequest = vi.fn()
let settings: NewsletterSettings | undefined
let readError: string | undefined

vi.mock('../../src/lib/auth', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/lib/auth')>(),
  protectedRequest: (...args: unknown[]) => protectedRequest(...args),
}))
vi.mock('../../src/lib/community', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/lib/community')>(),
  useResource: (path: string) => (path === '/admin/newsletter/settings' ? { data: settings, error: readError, refresh: vi.fn() } : { refresh: vi.fn() }),
}))

const { ApiError } = await import('../../src/lib/auth')
const { ParametresEnvoi } = await import('../../src/pages/admin/NewsletterAdmin')
const { ToastProvider } = await import('../../src/hooks/useToast')

const weekly: NewsletterSettings = {
  mode: 'WEEKLY', weekday: 6, time: '10:00', timeZone: 'Europe/Paris',
  nextDigestAt: '2026-12-26T09:00:00.000Z', lastDigestAt: '2026-12-19T09:00:00.000Z', pendingArticles: 3,
}
const renderSettings = () => render(<ToastProvider><ParametresEnvoi /></ToastProvider>)

describe('Paramètres d’envoi de la newsletter', () => {
  beforeEach(() => {
    protectedRequest.mockReset()
    settings = weekly
    readError = undefined
  })

  it('affiche les valeurs enregistrées, le prochain récapitulatif et les articles en attente', () => {
    renderSettings()
    expect(screen.getByRole('heading', { name: 'Paramètres d’envoi' })).toBeTruthy()
    expect((screen.getByRole('radio', { name: /Récapitulatif hebdomadaire/ }) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText('Jour d’envoi') as HTMLSelectElement).value).toBe('6')
    expect(screen.getAllByRole('option')).toHaveLength(7)
    const heure = screen.getByLabelText('Heure d’envoi') as HTMLInputElement
    expect(heure.value).toBe('10:00')
    expect(heure.getAttribute('aria-describedby')).toBe('nl-heure-hint')
    expect(screen.getByText(/Heure de Paris \(Europe\/Paris\)/)).toBeTruthy()
    expect(screen.getByText('samedi 26 décembre 2026 à 10:00 (heure de Paris)')).toBeTruthy()
    expect(screen.getByText('3')).toBeTruthy()
    // Aucun envoi manuel proposé.
    expect(screen.queryByRole('button', { name: /envoyer/i })).toBeNull()
  })

  it('masque le jour et l’heure en envoi à chaque publication', async () => {
    renderSettings()
    await userEvent.click(screen.getByRole('radio', { name: /Un e-mail à chaque publication/ }))
    expect(screen.queryByLabelText('Jour d’envoi')).toBeNull()
    expect(screen.queryByLabelText('Heure d’envoi')).toBeNull()
  })

  it('enregistre un nouveau jour et une nouvelle heure, avec message de succès', async () => {
    protectedRequest.mockResolvedValue({ ...weekly, weekday: 5, time: '18:30' })
    renderSettings()
    await userEvent.selectOptions(screen.getByLabelText('Jour d’envoi'), 'Vendredi')
    const heure = screen.getByLabelText('Heure d’envoi')
    await userEvent.clear(heure)
    await userEvent.type(heure, '18:30')
    await userEvent.click(screen.getByRole('button', { name: 'Enregistrer les paramètres d’envoi' }))
    await waitFor(() => expect(protectedRequest).toHaveBeenCalledWith('/admin/newsletter/settings', 'PUT', { mode: 'WEEKLY', weekday: 5, time: '18:30' }))
    expect((await screen.findAllByText('Paramètres enregistrés : récapitulatif le vendredi à 18:30 (heure de Paris).')).length).toBeGreaterThan(0)
  })

  it('refuse une heure vide sans appeler l’API', async () => {
    renderSettings()
    await userEvent.clear(screen.getByLabelText('Heure d’envoi'))
    await userEvent.click(screen.getByRole('button', { name: 'Enregistrer les paramètres d’envoi' }))
    expect((await screen.findByText(/Indiquez une heure au format HH:MM/)).closest('[role="alert"]')).toBeTruthy()
    expect(screen.getByLabelText('Heure d’envoi').getAttribute('aria-invalid')).toBe('true')
    expect(protectedRequest).not.toHaveBeenCalled()
  })

  it('affiche une erreur explicite si l’enregistrement échoue', async () => {
    protectedRequest.mockRejectedValue(new ApiError(403, 'Accès refusé'))
    renderSettings()
    await userEvent.click(screen.getByRole('radio', { name: /Un e-mail à chaque publication/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Enregistrer les paramètres d’envoi' }))
    expect(protectedRequest).toHaveBeenCalledWith('/admin/newsletter/settings', 'PUT', { mode: 'INDIVIDUAL', weekday: 6, time: '10:00' })
    expect((await screen.findAllByText(/Les paramètres n’ont pas été enregistrés/)).length).toBeGreaterThan(0)
  })

  it('envoi à chaque publication : aucun prochain récapitulatif annoncé', () => {
    settings = { ...weekly, mode: 'INDIVIDUAL', nextDigestAt: null, pendingArticles: 0 }
    renderSettings()
    expect(screen.getByText('Sans objet : envoi à chaque publication')).toBeTruthy()
  })

  it('lecture impossible : message d’erreur', () => {
    settings = undefined
    readError = 'Accès refusé.'
    renderSettings()
    expect(screen.getByText('Paramètres d’envoi indisponibles').closest('[role="alert"]')).toBeTruthy()
  })
})
