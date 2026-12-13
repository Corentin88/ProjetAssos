import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  nextListParams, pageRange, paginationItems, parsePageNumber, readPage, readPageSize,
} from '../src/lib/pagination.ts'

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

test('lit la page et la taille de l’adresse avec repli sur les valeurs par défaut', () => {
  assert.equal(readPage(null), 1)
  assert.equal(readPage('7'), 7)
  for (const invalid of ['0', '-2', '1.5', 'abc', '01', '99999999']) assert.equal(readPage(invalid), 1, invalid)
  for (const size of ['10', '20', '50', '100']) assert.equal(readPageSize(size), Number(size))
  for (const invalid of [null, '', '5', '25', '101', '1000', 'abc']) assert.equal(readPageSize(invalid), 20, String(invalid))
})

test('annonce la plage consultée, y compris sur la dernière page partielle et la liste vide', () => {
  assert.deepEqual(pageRange({ total: 154, page: 2, limit: 20, pages: 8 }, 20), { first: 21, last: 40 })
  assert.deepEqual(pageRange({ total: 154, page: 8, limit: 20, pages: 8 }, 14), { first: 141, last: 154 })
  assert.deepEqual(pageRange({ total: 0, page: 1, limit: 20, pages: 0 }, 0), { first: 0, last: 0 })
})

test('un changement de filtre ou de taille revient à la première page et conserve les autres critères', () => {
  const current = new URLSearchParams('q=jean&statut=actif&page=4&taille=50')
  assert.equal(nextListParams(current, 'statut', 'suspendu').toString(), 'q=jean&statut=suspendu&taille=50')
  assert.equal(nextListParams(current, 'taille', '10').toString(), 'q=jean&statut=actif&taille=10')
  assert.equal(nextListParams(current, 'q', '').toString(), 'statut=actif&taille=50')
  assert.equal(nextListParams(current, 'page', '5').toString(), 'q=jean&statut=actif&page=5&taille=50')
  assert.equal(nextListParams(current, 'page', '1').toString(), 'q=jean&statut=actif&taille=50')
  assert.equal(current.get('page'), '4')
})
