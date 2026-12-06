import assert from 'node:assert/strict'
import { test } from 'node:test'
import { paginationItems, parsePageNumber } from '../src/lib/pagination.ts'

test('n’affiche que les bornes, la page active et les pages proches', () => {
  assert.deepEqual(paginationItems(1, 134, true), [1, 2, '…', 134])
  assert.deepEqual(paginationItems(111, 134, true), [1, '…', 110, 111, 112, '…', 134])
  assert.deepEqual(paginationItems(134, 134, true), [1, '…', 133, 134])
  assert.deepEqual(paginationItems(2, 5, true), [1, 2, 3, 4, 5])
  assert.deepEqual(paginationItems(1, 6), [1, 2, 3, 4, 5, 6])
})

test('valide uniquement un numéro entier dans les bornes', () => {
  assert.equal(parsePageNumber('1', 134), 1)
  assert.equal(parsePageNumber('111', 134), 111)
  assert.equal(parsePageNumber('134', 134), 134)
  for (const invalid of ['', '0', '-1', '+1', '1.5', '1.0', '1e2', '135', '9007199254740993']) {
    assert.equal(parsePageNumber(invalid, 134), null, invalid)
  }
})
