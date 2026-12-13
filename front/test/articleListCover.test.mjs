import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveArticleListCover } from '../src/lib/articleListCover.ts'
import { categoryIconGroups, categoryIcons, searchCategoryIcons } from '../src/components/content/categoryIcons.ts'

test('les icônes conservées et les nouveautés sont uniques et recherchables sans accents', () => {
  const legacy = 'activity baby bike book-open calendar-days camera chef-hat circle-dot clapperboard compass dices drama dumbbell footprints hand-heart heart landmark leaf map-pin mountain music palette party-popper person-standing plane spade tree-pine trophy users utensils'.split(' ')
  const ids = new Set(categoryIcons.map(icon => icon.id))
  assert.equal(ids.size, categoryIcons.length)
  assert.equal(categoryIconGroups.length, 6)
  assert.ok(legacy.every(id => ids.has(id)))
  for (const [query, id] of [
    ['COUTURE PATCHWORK', 'scissors'], ['GEA ENTRETIEN', 'person-standing'],
    ['VELO VTT', 'bike'], ['POMME ARBRE', 'apple'], ['SCRABBLE LETTRES', 'letters'],
    ['GENEALOGIE ANCETRES', 'git-fork'], ['TIR PRECISION', 'target'], ['MARCHE RANDONNEE', 'footprints'],
    ['AQUARELLE PALETTE', 'palette'], ['METEO NUAGE', 'cloud-sun'],
  ]) assert.ok(searchCategoryIcons(query).flatMap(group => group.items).some(icon => icon.id === id), query)
  assert.deepEqual(searchCategoryIcons('introuvable commune artisanat'), [])
})

test('respecte les cinq niveaux, la disponibilité et l’ordre des catégories', () => {
  const cards = new Map([
    ['a', { visual: { icon: 'apple' } }],
    ['b', { defaultCoverMediaId: 'photo-b', visual: { mediaId: 'pictogramme' } }],
    ['c', { defaultCoverMediaId: 'photo-c' }],
  ])
  const images = new Map(['explicite', 'contenu', 'photo-b', 'photo-c', 'pictogramme', 'générique'].map(id => [id, { id }]))
  const article = { coverMediaId: 'explicite', firstImageMediaId: 'contenu', categorieIds: ['a', 'b', 'c'] }
  const cover = (input = article, generic = 'générique') =>
    resolveArticleListCover(input, id => cards.get(id), id => images.get(id), id => id === 'apple', generic)
  assert.equal(cover().media.id, 'explicite')
  assert.equal(Boolean(cover().isDefaultCover), false)
  assert.equal(cover({ ...article, coverMediaId: 'supprimé' }).media.id, 'contenu')
  const fallback = { ...article, coverMediaId: null, firstImageMediaId: null }
  assert.equal(cover(fallback).media.id, 'photo-b')
  cards.set('b', { visual: { mediaId: 'pictogramme' } })
  assert.equal(cover(fallback).media.id, 'photo-c')
  images.delete('photo-c')
  assert.deepEqual(cover(fallback).visual, { icon: 'apple' })
  assert.equal(cover({ ...fallback, categorieIds: ['b'] }).pictogram.id, 'pictogramme')
  assert.equal(cover({ ...fallback, categorieIds: [] }).media.id, 'générique')
  assert.equal(cover({ ...fallback, categorieIds: [] }).isDefaultCover, true)
  assert.equal(Boolean(cover(article, 'explicite').isDefaultCover), false)
  assert.equal(cover({ ...fallback, categorieIds: ['absente'] }, null).media, undefined)
  assert.equal(cover().media.id, 'explicite')
})
