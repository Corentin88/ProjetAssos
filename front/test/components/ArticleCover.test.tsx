import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Block, Category, Media } from '../../src/types'
import { rememberMedia } from '../../src/lib/contentStore'
import { resolveArticleListCover } from '../../src/lib/articleListCover'
import { firstArticleImage, resolveArticleCover } from '../../src/lib/selectors'

// Règles de présentation des couvertures (V1.1.1) : carte d'article et page détaillée. Rien n'est enregistré.
const media = (id: string): Media => ({
  id, file: `/media/${id}`, nom: `${id}.jpg`, tailleKo: 10, format: 'JPG', alt: `Texte de ${id}`, largeur: 800, hauteur: 600,
  createdAt: '2024-01-01T00:00:00.000Z',
})
for (const id of ['couverture', 'premiere', 'deuxieme', 'categorie', 'generique']) rememberMedia(media(id))

const image = (mediaId: string): Block => ({ id: `b-${mediaId}`, type: 'image', mediaId, alt: 'Texte saisi dans le bloc' } as Block)
const carousel = (...ids: string[]): Block => ({ id: `c-${ids[0]}`, type: 'carrousel', slides: ids.map(mediaId => ({ mediaId, alt: 'Diapositive' })) } as Block)
const paragraph: Block = { id: 'p', type: 'paragraphe', text: 'Texte' } as Block
const categories = new Map<string, Category>([['randonnees', {
  id: 'randonnees', nom: 'Randonnées', slug: 'randonnees', navigationGroup: 'SECTIONS', displayOrder: 0, defaultCoverMediaId: 'categorie',
}]])

/** Visuel de carte, avec la première image calculée depuis les blocs (comme l'aperçu d'administration). */
function card(coverMediaId: string | null, blocks: Block[], categorieIds = ['randonnees']) {
  const result = resolveArticleListCover({ coverMediaId, firstImageMediaId: firstArticleImage(blocks), categorieIds },
    id => categories.get(id), id => ['couverture', 'premiere', 'deuxieme', 'categorie', 'generique'].includes(id) ? media(id) : undefined,
    () => false, 'generique')
  return result.media?.id
}
const detail = (coverMediaId: string | null, blocks: Block[]) => resolveArticleCover(coverMediaId, blocks)?.id

describe('Couverture des articles', () => {
  afterEach(() => vi.restoreAllMocks())

  it('couverture différente de la première image : affichée sur la carte et dans la page', () => {
    const blocks = [paragraph, image('premiere')]
    expect(card('couverture', blocks)).toBe('couverture')
    expect(detail('couverture', blocks)).toBe('couverture')
  })

  it('couverture identique à la première image : carte inchangée, pas de répétition dans la page', () => {
    const blocks = [paragraph, image('couverture'), image('deuxieme')]
    expect(card('couverture', blocks)).toBe('couverture')
    expect(detail('couverture', blocks)).toBeUndefined()
    // L'image reste dans le contenu, avec son texte alternatif propre.
    expect(blocks.filter(block => block.type === 'image')).toHaveLength(2)
  })

  it('aucune couverture mais des images : première image sur la carte, aucune couverture dans la page', () => {
    const blocks = [paragraph, image('premiere'), image('deuxieme')]
    expect(card(null, blocks)).toBe('premiere')
    expect(detail(null, blocks)).toBeUndefined()
  })

  it('couverture sans image dans le contenu : affichée partout', () => {
    expect(card('couverture', [paragraph])).toBe('couverture')
    expect(detail('couverture', [paragraph])).toBe('couverture')
  })

  it('ni couverture ni image : illustration de la catégorie sur la carte, rien d’artificiel dans la page', () => {
    expect(card(null, [paragraph])).toBe('categorie')
    expect(detail(null, [paragraph])).toBeUndefined()
    // Sans catégorie : illustration générique du site sur la carte seulement.
    expect(card(null, [paragraph], [])).toBe('generique')
  })

  it('première image prise dans l’ordre réel des blocs, y compris dans un carrousel', () => {
    expect(firstArticleImage([paragraph, carousel('premiere', 'deuxieme'), image('couverture')])).toBe('premiere')
    expect(card(null, [carousel('deuxieme', 'premiere')])).toBe('deuxieme')
    // Couverture identique à la première image d'un carrousel : non répétée.
    expect(detail('premiere', [carousel('premiere', 'deuxieme')])).toBeUndefined()
    // Comparaison par identifiant : une autre image du carrousel ne masque pas la couverture.
    expect(detail('deuxieme', [carousel('premiere', 'deuxieme')])).toBe('deuxieme')
  })

  it('média indisponible ou non public : repli sans erreur ni requête', () => {
    const fetch = vi.spyOn(globalThis, 'fetch')
    expect(card('absente', [image('premiere')])).toBe('premiere')
    expect(detail('absente', [image('premiere')])).toBeUndefined()
    expect(card(null, [image('absente')])).toBe('categorie')
    expect(fetch).not.toHaveBeenCalled()
  })
})
