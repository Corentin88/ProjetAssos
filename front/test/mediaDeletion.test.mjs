import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deleteSequentially, deletionSummary } from '../src/lib/mediaDeletion.ts'

const failure = status => Object.assign(new Error('refus'), { status })
const items = [
  { id: 'image', nom: 'photo.png' },
  { id: 'pdf', nom: 'programme.pdf' },
  { id: 'document', nom: 'notes.txt' },
  { id: 'gpx', nom: 'carte.gpx' },
]

test('supprime une sélection mixte l’un après l’autre', async () => {
  const calls = []
  const result = await deleteSequentially(items, async id => { calls.push(id) })
  assert.deepEqual(calls, ['image', 'pdf', 'document', 'gpx'])
  assert.equal(result.deleted.length, 4)
  assert.equal(deletionSummary(result), '4 médias supprimés.')
})

test('conserve les médias refusés et poursuit malgré une erreur réseau', async () => {
  const errors = { pdf: failure(409), gpx: failure(0), document: failure(404) }
  const progress = []
  const result = await deleteSequentially(items, async id => { if (errors[id]) throw errors[id] }, done => progress.push(done))
  assert.deepEqual(progress, [0, 1, 2, 3])
  assert.deepEqual(result.deleted.map(item => item.id), ['image'])
  assert.deepEqual(result.refused.map(item => [item.id, item.gone]), [['pdf', false], ['document', true], ['gpx', false]])
  assert.equal(deletionSummary(result),
    '1 média supprimé. 3 médias conservés : « programme.pdf » (il est utilisé dans un contenu), « notes.txt » (il n’existe plus), « carte.gpx » (serveur injoignable).')
})

test('annonce un refus complet sans suppression', async () => {
  const result = await deleteSequentially([items[3]], async () => { throw failure(409) })
  assert.equal(deletionSummary(result), '1 média conservé : « carte.gpx » (il est utilisé dans un contenu).')
})
