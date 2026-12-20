import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryDetails, LibraryImage, MediaReplacementPlan } from '../../src/types'

// Remplacement d'une image : fichier local (comportement inchangé) ou image existante avec aperçu et confirmation.
const replaceMedia = vi.fn()
const mediaReplacementPlan = vi.fn()
const replaceMediaWithExisting = vi.fn()
const pickerProps = vi.fn()

vi.mock('../../src/lib/content', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/lib/content')>(),
  replaceMedia: (...args: unknown[]) => replaceMedia(...args),
  mediaReplacementPlan: (...args: unknown[]) => mediaReplacementPlan(...args),
  replaceMediaWithExisting: (...args: unknown[]) => replaceMediaWithExisting(...args),
}))
// Sélecteur simplifié : il reçoit le média exclu et choisit l'image « cible ».
vi.mock('../../src/components/admin/MediaPicker', () => ({
  MediaPicker: (props: { open: boolean; excludeId?: string; importable?: boolean; onChoose: (media: LibraryImage) => void; onClose: () => void }) => {
    pickerProps(props)
    return props.open ? <button type="button" onClick={() => { props.onChoose(target); props.onClose() }}>Choisir la cible</button> : null
  },
}))

// Aperçu de l'image : sans contexte d'affichage dans ce test.
vi.mock('../../src/components/content/ContentImage', () => ({ ContentImage: () => <span data-testid="apercu" /> }))

const { ApiError } = await import('../../src/lib/auth')
const { MediaReplaceDialog } = await import('../../src/components/admin/MediaReplaceDialog')

const target = {
  id: 'cible', type: 'IMAGE', nom: 'cible.jpg', file: '/f', thumbnail: '/t', tailleKo: 1, format: 'JPG', alt: 'Cible',
  largeur: 1, hauteur: 1, createdAt: '2024-01-01', folderId: null,
} as unknown as LibraryImage
const item = {
  ...target, id: 'source', nom: 'source.jpg', categorieIds: [], tagIds: [],
  usage: { articles: [], avatars: 0, association: false, trails: 0 },
} as unknown as LibraryDetails & { type: 'IMAGE' }
const plan = (replaceableCount: number): MediaReplacementPlan => ({
  replaceable: {
    articles: [{ id: 'a', titre: 'Sortie', statut: 'publie', versions: ['publiee'], references: 2 }],
    association: 1, categoryVisuals: [], categoryDefaultCovers: [], homeBanner: 0, defaultArticleCover: false,
  },
  protected: { trashedArticles: [{ id: 'b', titre: 'Ancien article' }], avatars: 0, homeBannerDuplicate: false },
  replaceableCount, protectedCount: 1,
})

describe('Remplacement d’une image', () => {
  const onDone = vi.fn().mockResolvedValue(undefined)
  beforeEach(() => {
    for (const mock of [replaceMedia, mediaReplacementPlan, replaceMediaWithExisting, pickerProps, onDone]) mock.mockClear()
  })

  it('propose deux sources distinctes et conserve l’import d’un fichier local', async () => {
    const user = userEvent.setup()
    render(<MediaReplaceDialog item={item} onClose={vi.fn()} onDone={onDone} />)
    expect(screen.getByRole('radio', { name: /Importer un fichier depuis l’ordinateur/ })).toHaveProperty('checked', true)
    expect(screen.getByRole('radio', { name: /Choisir une image existante de la médiathèque/ })).toBeTruthy()
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'photo.png', { type: 'image/png' })
    await user.upload(screen.getByLabelText(/^Nouveau fichier/), file)
    // jsdom ignore le fichier choisi dans sa validation native du champ obligatoire : soumission directe.
    fireEvent.submit(screen.getByRole('button', { name: 'Enregistrer' }).closest('form')!)
    await waitFor(() => expect(replaceMedia).toHaveBeenCalledWith('source', file))
    expect(onDone).toHaveBeenCalledWith('Image remplacée.')
    expect(replaceMediaWithExisting).not.toHaveBeenCalled()
  })

  it('image existante : média exclu, aperçu, confirmation explicite puis remplacement', async () => {
    const user = userEvent.setup()
    mediaReplacementPlan.mockResolvedValue(plan(3))
    replaceMediaWithExisting.mockResolvedValue({ replaced: 3, protectedCount: 1 })
    render(<MediaReplaceDialog item={item} onClose={vi.fn()} onDone={onDone} />)
    await user.click(screen.getByRole('radio', { name: /Choisir une image existante/ }))
    await user.click(screen.getByRole('button', { name: 'Choisir dans la médiathèque' }))
    expect(pickerProps).toHaveBeenLastCalledWith(expect.objectContaining({ open: true, excludeId: 'source', importable: false }))
    await user.click(screen.getByRole('button', { name: 'Choisir la cible' }))
    expect(mediaReplacementPlan).toHaveBeenCalledWith('source', 'cible')
    expect(await screen.findByText('3 références seront remplacées :')).toBeTruthy()
    expect(screen.getByText('1 article (versions en ligne et brouillons)')).toBeTruthy()
    expect(screen.getByText(/Article dans la corbeille : Ancien article/)).toBeTruthy()
    expect(screen.getByText('cible.jpg')).toBeTruthy()
    const submit = screen.getByRole('button', { name: 'Remplacer partout' })
    expect(submit).toHaveProperty('disabled', true)
    await user.click(screen.getByRole('checkbox', { name: 'Je confirme le remplacement dans tous les contenus listés.' }))
    await user.click(submit)
    await waitFor(() => expect(replaceMediaWithExisting).toHaveBeenCalledWith('source', 'cible', 3))
    expect(onDone).toHaveBeenCalledWith('Image remplacée dans 3 références. 1 référence protégée conserve l’image d’origine.')
  })

  it('contenus modifiés entre-temps : refus affiché, nouvel aperçu et nouvelle confirmation', async () => {
    const user = userEvent.setup()
    mediaReplacementPlan.mockResolvedValueOnce(plan(3)).mockResolvedValueOnce(plan(4))
    replaceMediaWithExisting.mockRejectedValue(new ApiError(409, 'Les contenus utilisant ce média ont changé.'))
    render(<MediaReplaceDialog item={item} onClose={vi.fn()} onDone={onDone} />)
    await user.click(screen.getByRole('radio', { name: /Choisir une image existante/ }))
    await user.click(screen.getByRole('button', { name: 'Choisir dans la médiathèque' }))
    await user.click(screen.getByRole('button', { name: 'Choisir la cible' }))
    await user.click(await screen.findByRole('checkbox', { name: /Je confirme/ }))
    await user.click(screen.getByRole('button', { name: 'Remplacer partout' }))
    expect(await screen.findByText('Les contenus utilisant ce média ont changé.')).toBeTruthy()
    expect(await screen.findByText('4 références seront remplacées :')).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: /Je confirme/ })).toHaveProperty('checked', false)
    expect(onDone).not.toHaveBeenCalled()
  })

  it('aucune référence modifiable : remplacement impossible', async () => {
    const user = userEvent.setup()
    mediaReplacementPlan.mockResolvedValue({ ...plan(0), replaceable: { ...plan(0).replaceable, articles: [], association: 0 } })
    render(<MediaReplaceDialog item={item} onClose={vi.fn()} onDone={onDone} />)
    await user.click(screen.getByRole('radio', { name: /Choisir une image existante/ }))
    await user.click(screen.getByRole('button', { name: 'Choisir dans la médiathèque' }))
    await user.click(screen.getByRole('button', { name: 'Choisir la cible' }))
    expect(await screen.findByText('Aucun contenu modifiable n’utilise cette image.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Remplacer partout' })).toHaveProperty('disabled', true)
  })
})
