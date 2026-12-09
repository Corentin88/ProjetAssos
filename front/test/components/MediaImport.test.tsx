import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MediaImport } from '../../src/components/admin/MediaImport'
import { ApiError } from '../../src/lib/auth'
import { uploadDocument, uploadMedia, uploadPdf } from '../../src/lib/content'

// Envois simulés : on vérifie ce que le composant transmet et ce qu'il affiche, pas le serveur.
vi.mock('../../src/lib/content', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/lib/content')>(),
  uploadDocument: vi.fn(), uploadMedia: vi.fn(), uploadPdf: vi.fn(), createMediaFolder: vi.fn(),
}))

const mebibyte = 1024 * 1024
const library = {
  current: undefined, byId: new Map(), folders: { refresh: vi.fn(), error: undefined }, results: { data: undefined },
} as unknown as Parameters<typeof MediaImport>[0]['library']

function file(name: string, type = '', size = 2048) {
  const value = new File(['x'], name, { type, lastModified: 1 })
  Object.defineProperty(value, 'size', { value: size })
  return value
}

function renderImport(props: Partial<Parameters<typeof MediaImport>[0]> = {}) {
  const onFinished = vi.fn(async () => undefined)
  const view = render(<MediaImport library={library} type="ALL" embedded onClose={vi.fn()} onFinished={onFinished} {...props} />)
  const input = view.container.querySelector<HTMLInputElement>('input[type="file"]')!
  // Le sélecteur de fichiers filtre par extension ; le dépôt par glisser n'a pas ce filtre : on teste la validation.
  const user = userEvent.setup({ applyAccept: false })
  return { ...view, input, user, onFinished }
}

/** Carte d'un fichier dans la liste d'import, identifiée par son nom. */
function entry(name: string) {
  return screen.getByText(name, { selector: 'p' }).closest('div.grid') as HTMLElement
}

describe('MediaImport', () => {
  beforeEach(() => {
    vi.mocked(uploadDocument).mockReset()
    vi.mocked(uploadMedia).mockReset()
    vi.mocked(uploadPdf).mockReset()
  })

  it('valide chaque fichier avant envoi : format, ancien Office, fichier vide et taille', async () => {
    const { input, user } = renderImport()
    await user.upload(input, [
      file('script.exe'), file('ancien.doc'), file('vide.txt', 'text/plain', 0),
      file('enorme.pdf', 'application/pdf', 21 * mebibyte), file('diaporama.pptx', '', 49 * mebibyte),
      file('photo.heic', 'image/heic'),
    ])
    expect(within(entry('script.exe')).getByRole('alert').textContent).toBe('Format de fichier non autorisé.')
    expect(within(entry('ancien.doc')).getByRole('alert').textContent).toContain('anciens formats Office binaires sont refusés')
    expect(within(entry('vide.txt')).getByRole('alert').textContent).toBe('Ce fichier est vide.')
    expect(within(entry('enorme.pdf')).getByRole('alert').textContent).toBe('Ce fichier dépasse 20 Mio.')
    expect(within(entry('photo.heic')).getByRole('alert').textContent).toContain('Convertissez votre photographie')
    // Présentation : limite propre de 50 Mio, le fichier de 49 Mio est accepté.
    expect(within(entry('diaporama.pptx')).queryByRole('alert')).toBeNull()
    expect(within(entry('diaporama.pptx')).getByText('En attente')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Importer' })).toBeTruthy()
  })

  it('import multiple avec refus partiel : envoi des seuls fichiers valides, y compris un document sans rappel', async () => {
    vi.mocked(uploadDocument).mockResolvedValue({ id: 'doc-1' } as never)
    vi.mocked(uploadMedia).mockRejectedValue(new ApiError(409, 'Un média porte déjà ce nom dans ce dossier.'))
    vi.mocked(uploadPdf).mockResolvedValue({ id: 'pdf-1' } as never)
    const { input, user, onFinished } = renderImport()
    await user.upload(input, [file('compte-rendu.rtf'), file('affiche.png', 'image/png'), file('budget.pdf', 'application/pdf'), file('ancien.doc')])
    await user.click(screen.getByRole('button', { name: 'Importer 3 fichiers' }))

    await waitFor(() => expect(onFinished).toHaveBeenCalledWith(false, ''))
    // Non-régression 6D.2 : le document est réellement envoyé même sans `onUploaded` (médiathèque).
    expect(uploadDocument).toHaveBeenCalledWith(expect.any(File), 'compte-rendu.rtf', undefined)
    expect(uploadPdf).toHaveBeenCalledWith(expect.any(File), 'budget.pdf', undefined)
    expect(uploadMedia).toHaveBeenCalledWith(expect.any(File), 'affiche.png', expect.any(String), undefined, undefined)
    expect(within(entry('compte-rendu.rtf')).getByText('Accepté')).toBeTruthy()
    expect(within(entry('budget.pdf')).getByText('Accepté')).toBeTruthy()
    expect(within(entry('affiche.png')).getByText('Refusé')).toBeTruthy()
    expect(within(entry('affiche.png')).getByRole('alert').textContent).toBe('Un média porte déjà ce nom dans ce dossier.')
    // Un refus de validation et un refus serveur : deux échecs annoncés, relance possible du seul fichier en erreur.
    expect(screen.getByText('2 fichier(s) en échec. Corrigez les erreurs puis relancez l’import.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Relancer l’import' })).toBeTruthy()
    // La destination est verrouillée après un premier succès.
    expect(screen.getByLabelText(/^Dossier de destination/).hasAttribute('disabled')).toBe(true)
  })

  it('transmet chaque média importé au parent quand un rappel est fourni', async () => {
    vi.mocked(uploadDocument).mockResolvedValue({ id: 'doc-1', type: 'DOCUMENT' } as never)
    const onUploaded = vi.fn()
    const { input, user, onFinished } = renderImport({ onUploaded })
    await user.upload(input, [file('note.txt', 'text/plain')])
    await user.click(screen.getByRole('button', { name: 'Importer' }))
    await waitFor(() => expect(onFinished).toHaveBeenCalledWith(true, ''))
    expect(onUploaded).toHaveBeenCalledWith({ id: 'doc-1', type: 'DOCUMENT' })
  })

  it('images seules : un fichier invalide bloque l’import et le texte alternatif est exigé', async () => {
    const { input, user } = renderImport({ type: 'IMAGE' })
    await user.upload(input, [file('photo.png', 'image/png'), file('notes.txt', 'text/plain')])
    expect(screen.getByRole('button', { name: 'Importer' }).hasAttribute('disabled')).toBe(true)
    await user.click(within(entry('notes.txt')).getByRole('button', { name: 'Retirer notes.txt' }))
    const submit = screen.getByRole('button', { name: 'Importer' })
    expect(submit.hasAttribute('disabled')).toBe(false)

    // Texte alternatif vidé : champ obligatoire, l'envoi est bloqué (validation du formulaire).
    const alt = screen.getByRole('textbox', { name: /Texte alternatif/ }) as HTMLTextAreaElement
    await user.clear(alt)
    expect(alt.required).toBe(true)
    expect(alt.validity.valueMissing).toBe(true)
    await user.click(submit)
    expect(uploadMedia).not.toHaveBeenCalled()

    // Image décorative : aucun texte alternatif exigé.
    vi.mocked(uploadMedia).mockResolvedValue({ id: 'img-1' } as never)
    await user.click(screen.getByRole('checkbox', { name: 'Image décorative' }))
    await user.click(screen.getByRole('button', { name: 'Importer' }))
    await waitFor(() => expect(uploadMedia).toHaveBeenCalledWith(expect.any(File), 'photo.png', '', undefined, true))
  })

  it('nombre maximal de fichiers respecté et doublons ignorés', async () => {
    const { input, user } = renderImport({ type: 'IMAGE', maxFiles: 1 })
    expect(input.multiple).toBe(false)
    const photo = file('photo.png', 'image/png')
    await user.upload(input, photo)
    await user.upload(input, photo)
    expect(screen.getAllByText('photo.png', { selector: 'p' })).toHaveLength(1)
    await user.upload(input, file('autre.png', 'image/png'))
    expect(screen.getByRole('alert').textContent).toContain('Vous pouvez ajouter au maximum 1 fichier(s)')
    expect(screen.queryByText('autre.png', { selector: 'p' })).toBeNull()
  })
})
