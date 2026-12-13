import assert from 'node:assert/strict'
import { test } from 'node:test'
import { consommerRetourGoogle, destinationConnexion, memoriserRetourGoogle } from '../src/lib/auth-return.ts'
import { discardRecovery, pauseRecovery, readRecovery, restrictRecovery, storeRecovery } from '../src/lib/editor-recovery.ts'
import { sessionWarning } from '../src/lib/session-warning.ts'

const user = { id: 'membre', statut: 'actif', role: 'utilisateur' }
const admin = { ...user, role: 'administrateur' }

test('revient à l’article et au bloc en gardant la recherche, selon les permissions actuelles', () => {
  const from = '/actualites/une-sortie?origine=liste%20locale#bloc-gpx'
  assert.equal(destinationConnexion({ from }, user), from)
  assert.equal(destinationConnexion(null, user), '/')
  assert.equal(destinationConnexion({ from, accountId: 'autre' }, user), '/')
  assert.equal(destinationConnexion({ from: '/admin/articles/nouveau' }, user), '/')
  assert.equal(destinationConnexion({ from: '/admin/articles/nouveau' }, admin), '/admin/articles/nouveau')
  assert.equal(destinationConnexion({ from }, { ...user, statut: 'suspendu' }), '/')
  for (const value of ['https://externe.test', '//externe.test', 'javascript:void(0)', 'data:text/plain,x',
    '/actualites/%2fexterne', '/actualites/../admin', '/actualites/%2e%2e', '/actualites/ok?x=%00', '/actualites/ok?x=%FF',
    '/admin/inconnue', '/actualites/ok#%0a', '/actualites/ok?x=\\externe']) {
    assert.equal(destinationConnexion({ from: value }, admin), '/')
  }
})

test('consomme une fois le retour OAuth et refuse un contexte périmé', context => {
  let value
  const previous = globalThis.sessionStorage
  globalThis.sessionStorage = {
    getItem: () => value,
    setItem: (_, item) => { value = item },
    removeItem: () => { value = undefined },
  }
  context.after(() => { globalThis.sessionStorage = previous })
  const proposal = { from: '/actualites/velo#bloc-gpx' }
  memoriserRetourGoogle(proposal)
  assert.deepEqual(consommerRetourGoogle(), proposal)
  assert.equal(consommerRetourGoogle(), null)
  value = JSON.stringify({ retour: proposal, expiresAt: Date.now() - 1 })
  assert.equal(consommerRetourGoogle(), null)
  memoriserRetourGoogle(proposal)
  memoriserRetourGoogle(null)
  assert.equal(consommerRetourGoogle(), null)
})

test('calcule l’avertissement à cinq minutes sur la limite serveur la plus proche', () => {
  const timing = { sessionId: 'session', now: 1000, inactivityExpiresAt: 361000, absoluteExpiresAt: 721000 }
  assert.equal(sessionWarning(timing, 59999).near, false)
  assert.deepEqual(sessionWarning(timing, 60000), { near: true, remaining: 300000, absolute: false })
  assert.deepEqual(sessionWarning(timing, 900000), { near: true, remaining: 0, absolute: false })
  assert.equal(sessionWarning({ ...timing, absoluteExpiresAt: 301000 }, 0).absolute, true)
})

test('réserve la rédaction au compte qui l’a commencée et purge l’instantané après abandon ou changement de compte', () => {
  restrictRecovery('a', true)
  const fields = { titre: 'Brouillon', blocks: [{ type: 'paragraphe', format: { richText: [{ text: 'Texte' }] } }],
    categorieIds: [], tagIds: [], coverMediaId: 'photo', dateProgrammation: '2027-01-01T10:00' }
  const entry = { owner: 'a', articleKey: 'nouveau', draftId: 'id', fields, media: [] }
  storeRecovery(entry)
  assert.deepEqual(readRecovery('a', 'nouveau')?.fields, fields)
  assert.equal(readRecovery('b'), undefined)
  assert.equal(readRecovery('a', 'autre-article'), undefined)
  pauseRecovery('a', 'nouveau')
  assert.deepEqual(readRecovery('a'), entry)
  restrictRecovery('b', true)
  storeRecovery(entry)
  assert.equal(readRecovery('a'), undefined)
  assert.equal(readRecovery('b'), undefined)
  restrictRecovery('a', true)
  storeRecovery(entry)
  restrictRecovery('a', false)
  assert.equal(readRecovery('a'), undefined)
  restrictRecovery('a', true)
  storeRecovery(entry)
  discardRecovery('a')
  assert.equal(readRecovery('a'), undefined)
})

test('refuse une rédaction périmée même si le navigateur a suspendu son minuteur', context => {
  const start = Date.now()
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start })
  restrictRecovery('a', true)
  storeRecovery({ owner: 'a', articleKey: 'nouveau', draftId: 'id', fields: {}, media: [] })
  pauseRecovery('a', 'nouveau')
  context.mock.timers.setTime(start + 30 * 60_000)
  assert.equal(readRecovery('a'), undefined)
  context.mock.timers.tick(1)
  discardRecovery()
})
