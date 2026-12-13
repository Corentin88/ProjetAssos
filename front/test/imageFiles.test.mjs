import assert from 'node:assert/strict'
import { test } from 'node:test'
import { heicMessage, imageFileError, imageMaxMiB } from '../src/lib/imageFiles.ts'

const file = (name, size, type = '') => ({ name, size, type })
const mebibyte = 1024 * 1024

test('annonce les formats acceptés et refuse HEIC avec un message dédié', () => {
  for (const name of ['a.jpg', 'a.JPEG', 'a.png', 'a.webp', 'a.avif', 'a.gif'])
    assert.equal(imageFileError(file(name, 10), imageMaxMiB.library), undefined, name)
  assert.equal(imageFileError(file('IMG_0001.HEIC', 10), imageMaxMiB.library), heicMessage)
  assert.equal(imageFileError(file('photo', 10, 'image/heif'), imageMaxMiB.library), heicMessage)
  for (const name of ['a.tiff', 'a.bmp', 'a.svg', 'a.ico', 'a.cr2'])
    assert.match(imageFileError(file(name, 10), imageMaxMiB.library), /Format non autorisé/, name)
})

test('applique les limites de taille aux frontières exactes', () => {
  assert.equal(imageFileError(file('a.gif', 0), 20), 'Ce fichier est vide.')
  assert.equal(imageFileError(file('a.gif', 20 * mebibyte), imageMaxMiB.library), undefined)
  assert.equal(imageFileError(file('a.gif', 20 * mebibyte + 1), imageMaxMiB.library), 'Ce fichier dépasse 20 Mio.')
  assert.equal(imageFileError(file('a.png', 10 * mebibyte), imageMaxMiB.avatar), undefined)
  assert.equal(imageFileError(file('a.png', 10 * mebibyte + 1), imageMaxMiB.avatar), 'Ce fichier dépasse 10 Mio.')
})
