import { useState } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { TrailEditor } from '../../src/components/admin/TrailEditor'
import { defaultTrailVisibility, emptyTrail } from '../../src/lib/mapBlocks'
import type { Block, GpxPreview } from '../../src/types'

vi.mock('../../src/lib/auth', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/lib/auth')>(),
  protectedRequest: vi.fn(async () => { throw new Error('aucun appel réseau attendu') }),
  useCurrentUser: () => ({ id: 'admin-1' }),
}))
// Carte Leaflet hors périmètre (testée en E2E) ; sélecteur remplacé par le choix d'un GPX fourni par le test.
vi.mock('../../src/components/content/TrailMap', () => ({ TrailMap: () => <p>Carte du parcours</p> }))
let gpxToChoose: object | undefined
vi.mock('../../src/components/admin/MediaPicker', () => ({
  MediaPicker: ({ open, onChoose }: { open: boolean; onChoose: (item: object) => void }) =>
    open ? <button type="button" onClick={() => onChoose(gpxToChoose!)}>Choisir le GPX de test</button> : null,
}))

const preview: GpxPreview = {
  segments: [[[48.1, 6.5, 400], [48.2, 6.6, 450]]], samples: [],
  details: {
    name: 'Boucle du lac', distance: 12.4, durationSeconds: 3 * 3600 + 15 * 60,
    departureAt: '2026-05-01T07:00:00.000Z', arrivalAt: '2026-05-01T10:15:00.000Z',
    elevationGain: 320, elevationLoss: 318, elevationMin: 380, elevationMax: 620,
  },
  elevationSource: 'gpx', enrichment: 'complete', enrichedAvailable: false,
} as unknown as GpxPreview

/** Parent contrôlé : applique les modifications comme l'éditeur d'article et les enregistre. */
function renderTrail(initial: Partial<Block> = {}) {
  const patches: Partial<Block>[] = []
  const onDurationError = vi.fn()
  let current: Block = { id: 'r1', type: 'randonnee', trail: emptyTrail, visibility: defaultTrailVisibility, ...initial }
  function Parent() {
    const [block, setBlock] = useState(current)
    return <TrailEditor block={block} onDurationError={onDurationError} onChange={patch => {
      patches.push(patch)
      setBlock(previous => (current = { ...previous, ...patch }))
    }} />
  }
  render(<Parent />)
  return { patches, onDurationError, block: () => current }
}

describe('TrailEditor', () => {
  it('transmet au parent les champs saisis, et null pour un nombre effacé', async () => {
    const user = userEvent.setup()
    const { block } = renderTrail()
    await user.type(screen.getByRole('textbox', { name: /^Nom du parcours/ }), 'Tour du lac')
    await user.selectOptions(screen.getByRole('combobox', { name: /^Difficulté/ }), 'Intermédiaire')
    const distance = screen.getByRole('spinbutton', { name: /^Distance \(km\)/ })
    await user.type(distance, '8.5')
    expect(block().trail).toMatchObject({ name: 'Tour du lac', difficulty: 'MEDIUM', distance: 8.5 })
    await user.clear(distance)
    expect(block().trail?.distance).toBeNull()
    await user.type(screen.getByRole('textbox', { name: /^Description du parcours/ }), 'Sentier balisé.')
    expect(block().trail?.description).toBe('Sentier balisé.')
  })

  it('durée : valeur invalide signalée sans modifier la donnée, puis conversion en secondes', async () => {
    const user = userEvent.setup()
    const { block, onDurationError } = renderTrail()
    await user.type(screen.getByRole('spinbutton', { name: /^Heures/ }), '2')
    expect(block().trail?.durationSeconds).toBe(7200)
    const minutes = screen.getByRole('spinbutton', { name: /^Minutes/ })
    await user.type(minutes, '75')
    expect(screen.getByText('Saisissez un nombre entier de minutes compris entre 0 et 59.')).toBeTruthy()
    expect(minutes.getAttribute('aria-invalid')).toBe('true')
    expect(onDurationError).toHaveBeenLastCalledWith('r1', 'blk-r1-duration-minutes')
    // La dernière durée valide est conservée tant que la saisie est invalide.
    expect(block().trail?.durationSeconds).toBe(7200 + 7 * 60)
    await user.clear(minutes)
    await user.type(minutes, '30')
    expect(block().trail?.durationSeconds).toBe(2 * 3600 + 30 * 60)
    expect(onDurationError).toHaveBeenLastCalledWith('r1', undefined)
    expect(screen.queryByText('Saisissez un nombre entier de minutes compris entre 0 et 59.')).toBeNull()
  })

  it('association d’un GPX : mesures préremplies transmises au parent, nom saisi conservé', async () => {
    const user = userEvent.setup()
    gpxToChoose = { id: 'gpx-1', type: 'GPX', nom: 'Boucle du lac de recette', preview }
    const { block } = renderTrail({ trail: { ...emptyTrail, name: 'Nom choisi par la rédaction' } })
    await user.click(screen.getByRole('button', { name: 'Choisir un GPX' }))
    await user.click(screen.getByRole('button', { name: 'Choisir le GPX de test' }))

    await waitFor(() => expect(block().mediaId).toBe('gpx-1'))
    expect(block().mapPreview).toEqual({ segments: preview.segments, samples: preview.samples })
    expect(block().trail).toMatchObject({
      name: 'Nom choisi par la rédaction', distance: 12.4, durationSeconds: 11700,
      elevationGain: 320, elevationLoss: 318, elevationMin: 380, elevationMax: 620,
    })
    expect(screen.getByText('Fichier associé : Boucle du lac de recette')).toBeTruthy()
    expect(screen.getByText('Analyse altimétrique terminée.')).toBeTruthy()
    expect((screen.getByRole('spinbutton', { name: /^Heures/ }) as HTMLInputElement).value).toBe('3')
    expect((screen.getByRole('spinbutton', { name: /^Minutes/ }) as HTMLInputElement).value).toBe('15')

    // Retrait : le parent ne garde ni fichier ni aperçu de carte.
    await user.click(screen.getByRole('button', { name: 'Retirer le GPX' }))
    expect(block().mediaId).toBeUndefined()
    expect(block().mapPreview).toBeNull()
  })

  it('GPX illisible : erreur affichée, aucune donnée transmise', async () => {
    const user = userEvent.setup()
    gpxToChoose = { id: 'gpx-2', type: 'GPX', nom: 'Vide', preview: { ...preview, segments: [[[48.1, 6.5, 400]]] } }
    const { patches } = renderTrail()
    await user.click(screen.getByRole('button', { name: 'Choisir un GPX' }))
    await user.click(screen.getByRole('button', { name: 'Choisir le GPX de test' }))
    expect((await screen.findByRole('alert')).textContent)
      .toBe('Association du GPX impossible. Le tracé GPX n’a pas pu être lu. Réessayez.')
    expect(patches).toEqual([])
  })

  it('visibilité et carte : options transmises, mode pentes désactivé avec les pentes', async () => {
    const user = userEvent.setup()
    const { block } = renderTrail()
    await user.click(screen.getByRole('checkbox', { name: 'Dénivelé positif' }))
    expect(block().visibility).toMatchObject({ elevationGain: false, elevationLoss: true })
    await user.selectOptions(screen.getByRole('combobox', { name: /^Mode initial de la carte/ }), 'Pentes en couleur')
    expect(block().mapSettings?.initialMode).toBe('slopes')
    await user.click(screen.getByRole('checkbox', { name: 'Autoriser les pentes en couleur' }))
    expect(block().mapSettings).toMatchObject({ slopes: false, initialMode: 'classic' })
    expect((screen.getByRole('option', { name: 'Pentes en couleur' }) as HTMLOptionElement).disabled).toBe(true)
    await user.click(screen.getByRole('checkbox', { name: 'Afficher la carte' }))
    expect(block().visibility?.map).toBe(false)
    expect(screen.getByRole('group', { name: 'Options de la carte' }).hasAttribute('disabled')).toBe(true)
  })

  it('erreurs de validation du parent reliées aux champs', () => {
    render(<TrailEditor block={{ id: 'r1', type: 'randonnee', trail: emptyTrail }} onChange={vi.fn()}
      errors={{ 'blk-r1-name': 'Le nom du parcours est obligatoire.', 'blk-r1-file': 'Associez un fichier GPX.' }} />)
    const name = screen.getByRole('textbox', { name: /^Nom du parcours/ })
    expect(name.getAttribute('aria-invalid')).toBe('true')
    expect(name.getAttribute('aria-describedby')).toContain('blk-r1-name-err')
    expect(screen.getByText('Le nom du parcours est obligatoire.')).toBeTruthy()
    const file = screen.getByRole('button', { name: 'Choisir un GPX' })
    expect(file.getAttribute('aria-describedby')).toBe('blk-r1-file-err')
    expect(document.getElementById('blk-r1-file-err')?.textContent).toBe('Associez un fichier GPX.')
  })
})
