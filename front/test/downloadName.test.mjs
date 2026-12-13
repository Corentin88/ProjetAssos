import assert from 'node:assert/strict'
import { test } from 'node:test'
import { attachmentName } from '../src/lib/downloadName.ts'

test('lit le nom UTF-8 du GPX téléchargé, avec repli ASCII', () => {
  assert.equal(attachmentName("attachment; filename=\"Lac _t_.gpx\"; filename*=UTF-8''Lac%20%C3%A9t%C3%A9.gpx"), 'Lac été.gpx')
  assert.equal(attachmentName('attachment; filename="parcours.gpx"'), 'parcours.gpx')
  assert.equal(attachmentName("attachment; filename=\"a.gpx\"; filename*=UTF-8''%E0%A4.gpx"), 'a.gpx')
  assert.equal(attachmentName(null), undefined)
  assert.equal(attachmentName('attachment'), undefined)
})
