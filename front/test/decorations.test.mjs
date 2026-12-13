import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decorationTheme, decorationThemes, decorationView, parsePreview } from '../src/decorations/themes.ts'
import {
  findConflict, formRule, initialForm, parisToday, schedulePayload, validateForm,
} from '../src/decorations/schedule.ts'
import { publishedArticlePath } from '../src/lib/article-navigation.ts'

const schedule = (values) => ({
  id: 'x', theme: 'NOEL', startDate: '2026-12-20', endDate: '2026-12-26',
  message: '', placements: ['NAVBAR'], animations: true,
  enabled: true, state: 'upcoming', ...values,
})

test('catalogue : 14 thèmes uniques, emplacements par défaut inclus dans les emplacements proposés', () => {
  assert.equal(decorationThemes.length, 14)
  assert.equal(new Set(decorationThemes.map(theme => theme.id)).size, 14)
  for (const theme of decorationThemes) {
    assert.ok(theme.defaults.length > 0, theme.id)
    assert.ok(theme.defaults.every(placement => theme.placements.includes(placement)), theme.id)
  }
  assert.equal(decorationTheme('COMMEMORATION').animated, false)
  assert.equal(decorationTheme('INCONNU'), undefined)
})

test('préférences visiteur : masquage complet, animations coupées et mouvement réduit', () => {
  const active = { theme: 'NOEL', message: 'Joyeux Noël', placements: ['NAVBAR', 'LOGO'], animations: true }
  const all = { decorations: true, animations: true, reducedMotion: false }
  assert.equal(decorationView(active, { ...all, decorations: false }), null)
  assert.equal(decorationView(null, all), null)
  assert.equal(decorationView(active, all).animate, true)
  assert.equal(decorationView(active, { ...all, animations: false }).animate, false)
  assert.equal(decorationView(active, { ...all, reducedMotion: true }).animate, false)
  // La Commémoration n'est jamais animée, même si la donnée le demandait.
  assert.equal(decorationView({ ...active, theme: 'COMMEMORATION', placements: ['BANNER'] }, all).animate, false)
})

test('aperçu : seules les valeurs du catalogue et un texte simple sont acceptés', () => {
  assert.equal(parsePreview({ theme: 'X', message: '', placements: [] }), null)
  assert.equal(parsePreview('NOEL'), null)
  const preview = parsePreview({ theme: 'HALLOWEEN', message: '  <b>Bouh</b>\n !  ', placements: ['LOGO', 'INCONNU'], animations: true })
  assert.equal(preview.message, 'bBouh/b !')
  assert.deepEqual(preview.placements, ['LOGO'])
  assert.equal(preview.animations, true)
  assert.equal(parsePreview({ theme: 'NOEL', message: 'é'.repeat(200), placements: [] }).message.length, 120)
})

test('les 14 thèmes proposent les deux mêmes modes sans dates imposées', () => {
  const today = '2026-12-06'
  for (const { id } of decorationThemes) {
    const scheduled = initialForm(id, today)
    assert.equal(scheduled.mode, 'SCHEDULED')
    assert.deepEqual([scheduled.startDate, scheduled.endDate], [today, today])
    const immediate = initialForm(id, today, true)
    assert.deepEqual(formRule(immediate, today), { startDate: today, endDate: null })
    assert.equal('endDate' in schedulePayload(immediate), false)
  }
})

test('validation des dates, message et emplacements', () => {
  const today = '2026-12-06'
  const base = initialForm('AUTOMNE', today)
  assert.deepEqual(validateForm(base, today), {})
  assert.deepEqual(validateForm({ ...base, endDate: '2040-01-01' }, today), {})
  assert.ok(validateForm({ ...base, endDate: '' }, today).endDate)
  assert.ok(validateForm({ ...base, endDate: '2026-12-05' }, today).endDate)
  assert.ok(validateForm({ ...base, placements: [] }, today).placements)
  assert.ok(validateForm({ ...base, message: '<script>' }, today).message)
  assert.ok(validateForm({ ...base, message: 'a'.repeat(121) }, today).message)
})

test('corps envoyé : emplacements du thème et commémoration sans animation', () => {
  const form = { ...initialForm('COMMEMORATION', '2026-12-06'), placements: ['BANNER', 'BACKGROUND'], animations: true }
  const payload = schedulePayload(form)
  assert.equal(payload.animations, false)
  assert.deepEqual(payload.placements, ['BANNER'])
  assert.deepEqual([payload.mode, payload.startDate, payload.endDate], ['SCHEDULED', '2026-12-06', '2026-12-06'])
})

test('chevauchements : dates incluses, fin ouverte et périodes désactivées', () => {
  const today = '2026-12-06'
  const rule = startDate => ({ startDate, endDate: startDate })
  assert.equal(findConflict(rule('2026-12-26'), [schedule({})], today)?.other.id, 'x')
  assert.equal(findConflict(rule('2026-12-27'), [schedule({})], today), null)
  assert.ok(findConflict(rule('2030-01-01'), [schedule({ endDate: null })], today))
  assert.equal(findConflict(rule('2030-01-01'), [schedule({ endDate: null, enabled: false })], today), null)
})

test('date du jour calculée à Paris', () => {
  assert.equal(parisToday(new Date('2026-12-31T22:59:59Z')), '2026-12-31')
  assert.equal(parisToday(new Date('2026-12-31T23:00:00Z')), '2027-01-01')
  assert.equal(parisToday(new Date('2027-07-13T22:00:00Z')), '2027-07-14')
})

test('bouton « Voir l’article publié » : uniquement si une version est en ligne', () => {
  assert.equal(publishedArticlePath({ statut: 'publie', slug: 'sortie-au-hohneck' }), '/actualites/sortie-au-hohneck')
  assert.equal(publishedArticlePath({ statut: 'brouillon', slug: 'a' }), null)
  assert.equal(publishedArticlePath({ statut: 'programme', slug: 'a' }), null)
  assert.equal(publishedArticlePath({ statut: 'corbeille', slug: 'a' }), null)
  assert.equal(publishedArticlePath(undefined), null)
})
