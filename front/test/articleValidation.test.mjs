import assert from 'node:assert/strict'
import test from 'node:test'
import { articleValidationErrors, blockValidationErrors } from '../src/lib/articleValidation.ts'

const now = new Date('2026-12-10T10:00:00Z')
const input = (changes = {}) => ({
  titre: 'Sortie du dimanche',
  blocks: [],
  editorialDate: null,
  initialEditorialDate: null,
  dateProgrammation: '',
  dateFieldId: 'art-prog',
  scheduled: false,
  invalidDurationFields: {},
  ...changes,
})

test('sans validation demandée, aucune erreur n’est affichée', () => {
  assert.deepEqual(articleValidationErrors(null, input({ titre: '' }), now), {})
})

test('un brouillon peut rester incomplet, une publication exige un titre et des blocs complets', () => {
  const incomplet = input({ titre: ' ', blocks: [{ id: 'v', type: 'video' }, { id: 'c', type: 'carrousel', slides: [] }] })
  assert.deepEqual(articleValidationErrors('draft', incomplet, now), {})
  assert.deepEqual(Object.keys(articleValidationErrors('publish', incomplet, now)), ['art-titre', 'blk-v', 'blk-c-slides'])
})

test('un article déjà programmé applique les règles de publication même à un enregistrement', () => {
  assert.ok(articleValidationErrors('draft', input({ titre: '', scheduled: true }), now)['art-titre'])
})

test('la programmation exige une date future ; la reprogrammation ne contrôle que la date', () => {
  const passe = input({ titre: '', dateProgrammation: '2026-12-10T09:00:00Z', dateFieldId: 'art-prog-reprog' })
  assert.deepEqual(Object.keys(articleValidationErrors('schedule', passe, now)), ['art-prog-reprog', 'art-titre'])
  assert.deepEqual(Object.keys(articleValidationErrors('reprogram', passe, now)), ['art-prog-reprog'])
  const futur = input({ dateProgrammation: '2026-12-11T09:00:00Z' })
  assert.deepEqual(articleValidationErrors('schedule', futur, now), {})
})

test('une date éditoriale future est refusée, sauf si elle était déjà enregistrée', () => {
  assert.ok(articleValidationErrors('draft', input({ editorialDate: '2026-12-11' }), now)['art-date-editoriale'])
  assert.deepEqual(articleValidationErrors('draft', input({ editorialDate: '2026-12-11', initialEditorialDate: '2026-12-11' }), now), {})
  assert.deepEqual(articleValidationErrors('draft', input({ editorialDate: '2026-12-10' }), now), {})
})

test('les adresses de vidéo et de lien sont vérifiées dès qu’elles sont saisies', () => {
  const blocks = [
    { id: 'v', type: 'video', url: 'https://exemple.fr/video' },
    { id: 'l', type: 'lien', url: 'javascript:alert(1)' },
  ]
  assert.deepEqual(articleValidationErrors('draft', input({ blocks }), now), {
    'blk-v': 'Saisissez une adresse YouTube valide.',
    'blk-url-l': 'Saisissez une adresse de lien valide.',
  })
  const valides = [
    { id: 'v', type: 'video', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
    { id: 'l', type: 'lien', url: '/association' },
  ]
  assert.deepEqual(articleValidationErrors('publish', input({ blocks: valides }), now), {})
})

test('une randonnée signale la durée en cours de saisie et les valeurs incohérentes', () => {
  const blocks = [{
    id: 'r', type: 'randonnee', mediaId: 'gpx',
    trail: { name: 'Boucle', distance: -1, elevationMin: 500, elevationMax: 400, departureAt: '2026-12-10T10:00', arrivalAt: '2026-12-10T09:00' },
  }]
  const errors = articleValidationErrors('draft', input({ blocks, invalidDurationFields: { r: 'blk-r-duration-minutes' } }), now)
  assert.deepEqual(Object.keys(errors).sort(), [
    'blk-r-arrivalAt', 'blk-r-distance', 'blk-r-duration-minutes', 'blk-r-elevationMax',
  ])
})

test('une localisation exige des coordonnées valides, et un marqueur placé pour être publiée', () => {
  const horsBornes = input({ blocks: [{ id: 'g', type: 'localisation', location: { latitude: 91, longitude: 0 } }] })
  assert.ok(articleValidationErrors('draft', horsBornes, now)['blk-g-latitude'])
  const sansMarqueur = input({ blocks: [{ id: 'g', type: 'localisation', location: {} }] })
  assert.deepEqual(articleValidationErrors('draft', sansMarqueur, now), {})
  assert.ok(articleValidationErrors('publish', sansMarqueur, now)['blk-g-latitude'])
})

test('page Association : blocs vérifiés comme une publication, sans règle propre aux articles', () => {
  const blocks = [
    { id: 'c', type: 'carrousel', slides: [{ mediaId: 'm', alt: 'Seule image' }] },
    { id: 'd', type: 'document', document: { items: [] } },
    { id: 'p', type: 'paragraphe', text: '' },
  ]
  assert.deepEqual(Object.keys(blockValidationErrors(blocks, { publication: true })).sort(), ['blk-c-slides', 'blk-d-documents'])
  // Mêmes règles que l'éditeur d'article à la publication.
  assert.deepEqual(blockValidationErrors(blocks, { publication: true }),
    articleValidationErrors('publish', input({ blocks }), now))
})
