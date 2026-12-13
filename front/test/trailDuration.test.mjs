import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatTrailDuration, parseTrailDuration, splitTrailDuration } from '../src/lib/trailDuration.ts'

test('préremplit une durée GPX à la minute et distingue une mesure absente du zéro', () => {
  assert.deepEqual(splitTrailDuration(9027), { hours: '2', minutes: '30' })
  assert.deepEqual(splitTrailDuration(0), { hours: '0', minutes: '0' })
  assert.deepEqual(splitTrailDuration(null), { hours: '', minutes: '' })
})

test('convertit la saisie manuelle, y compris au-delà de 24 heures', () => {
  assert.equal(parseTrailDuration({ hours: '26', minutes: '15' }).seconds, 94500)
  assert.equal(parseTrailDuration({ hours: '2', minutes: '' }).seconds, 7200)
  assert.equal(parseTrailDuration({ hours: '', minutes: '45' }).seconds, 2700)
  assert.equal(parseTrailDuration({ hours: '', minutes: '0' }).seconds, 0)
  assert.equal(parseTrailDuration({ hours: '', minutes: '' }).seconds, null)
})

test('signale les saisies invalides et les dépassements de capacité', () => {
  for (const hours of ['-1', '1.5', '2501999792984', null]) {
    const result = parseTrailDuration({ hours, minutes: '' })
    assert.ok(result.errors?.hours)
    assert.equal(result.seconds, undefined)
  }
  for (const minutes of ['-1', '60', '1.5', null]) {
    const result = parseTrailDuration({ hours: '', minutes })
    assert.ok(result.errors?.minutes)
    assert.equal(result.seconds, undefined)
  }
})

test('affiche la durée publique sous une forme lisible', () => {
  for (const [seconds, expected] of [[0, '0 min'], [27, '27 s'], [2700, '45 min'],
    [7200, '2 h'], [9027, '2 h 30 min'], [94500, '26 h 15 min']]) {
    assert.equal(formatTrailDuration(seconds), expected)
  }
})
