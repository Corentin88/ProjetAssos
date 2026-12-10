import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { isAppleMobile, isStandalone, observeInstallation } from '../src/lib/pwa-install.ts'
import { mayReload, observeWorkerUpdates } from '../src/lib/pwa-update.ts'
import { siteName, siteShortName } from '../src/lib/siteIdentity.ts'

const read = (path, encoding) => readFile(new URL(path, import.meta.url), encoding)

test('le manifeste démarre à l’accueil et fournit les deux variantes de chaque taille', async () => {
  const { id, display, name, short_name, start_url, scope, icons, lang, orientation, prefer_related_applications } =
    JSON.parse(await read('../public/manifest.webmanifest', 'utf8'))
  assert.equal(id, '/projetassos')
  assert.equal(name, siteName)
  assert.equal(short_name, siteShortName)
  assert.equal(lang, 'fr')
  assert.equal(display, 'standalone')
  assert.equal(start_url, './')
  assert.equal(scope, './')
  assert.equal(orientation, undefined)
  assert.equal(prefer_related_applications, undefined)
  assert.deepEqual(icons.map(icon => [icon.sizes, icon.purpose]),
    [['192x192', 'any'], ['512x512', 'any'], ['192x192', 'maskable'], ['512x512', 'maskable']])
  for (const { src, sizes, type } of [...icons, { src: 'pwa/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }]) {
    const png = await read('../public/' + src)
    assert.equal(type, 'image/png')
    assert.equal(png.toString('ascii', 1, 4), 'PNG')
    assert.equal(png.readUInt32BE(16) + 'x' + png.readUInt32BE(20), sizes)
  }
})

test('propose une invite unique par geste utilisateur et suit annulation et installation', async () => {
  const browser = new EventTarget()
  const state = observeInstallation(browser)
  let prompted = 0
  await state.install()
  assert.equal(state.available(), false)
  const prompt = () => Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    async prompt() { ++prompted; return { outcome: 'dismissed' } },
  })
  const first = prompt()
  browser.dispatchEvent(first)
  assert.equal(first.defaultPrevented, true)
  assert.equal(state.available(), true)
  assert.equal(prompted, 0)
  await state.install()
  await state.install()
  assert.equal(prompted, 1)
  assert.equal(state.available(), false)
  browser.dispatchEvent(prompt())
  browser.dispatchEvent(new Event('appinstalled'))
  assert.equal(state.available(), false)
  assert.equal(isStandalone(true), true)
  assert.equal(isStandalone(false, true), true)
  assert.equal(isStandalone(false, false), false)
  assert.equal(isAppleMobile('AppleWebKit', 'MacIntel', 5), true)
  assert.equal(isAppleMobile('AppleWebKit', 'MacIntel', 0), false)
})

test('la mise à jour attend le geste explicite et ne recharge que la fenêtre qui l’a demandé', () => {
  const original = {}
  let reloads = 0
  let messages = 0
  const next = { postMessage(message) { assert.equal(message, 'activate-update'); ++messages } }
  const first = Object.assign(new EventTarget(), { controller: original })
  const second = Object.assign(new EventTarget(), { controller: original })
  const registration = Object.assign(new EventTarget(), { waiting: next, installing: null })
  const visible = []
  const one = observeWorkerUpdates(first, registration, available => visible.push(available), () => reloads++)
  const two = observeWorkerUpdates(second, registration, () => {}, () => reloads++)
  assert.deepEqual(visible, [true])
  assert.equal(messages + reloads, 0)
  assert.equal(mayReload(true, () => assert.fail('Le brouillon doit bloquer la mise à jour')), false)
  assert.equal(mayReload(false, () => false), false)
  assert.equal(mayReload(false, () => true), true)
  one.activate()
  assert.equal(messages, 1)
  assert.equal(reloads, 0)
  registration.waiting = null
  for (const container of [first, second]) {
    container.controller = next
    container.dispatchEvent(new Event('controllerchange'))
  }
  assert.equal(reloads, 1)
  two.activate()
  assert.equal(reloads, 2)
  one.disconnect()
  two.disconnect()
})

const origin = 'https://association.test'
const scope = origin + '/demo/'
const asset = 'assets/index-ABCD1234.js'
const prefix = 'projetassos-pwa:/demo/:'
const offline = 'pwa/offline.html'

async function worker(fetch, initialCaches = []) {
  const handlers = new Map()
  const entries = new Map(initialCaches)
  const precached = []
  let claimed = false
  let activated = false
  runInNewContext((await read('../pwa/service-worker.js', 'utf8'))
    .replace('__PWA_CONFIG__', JSON.stringify({ version: 'v2', assets: [asset] })), {
    self: {
      registration: { scope },
      addEventListener: (name, handler) => handlers.set(name, handler),
      clients: { claim: async () => { claimed = true } },
      skipWaiting: async () => { activated = true },
    },
    URL, Request, Response, fetch,
    caches: {
      has: async name => entries.has(name),
      open: async name => {
        if (!entries.has(name)) entries.set(name, new Map())
        return { addAll: async requests => {
          precached.push(...requests)
          for (const request of requests) entries.get(name).set(request.url, new Response(request.url))
        } }
      },
      keys: async () => [...entries.keys()],
      delete: async name => entries.delete(name),
      match: async (url, { cacheName }) => entries.get(cacheName)?.get(url)?.clone(),
    },
  })

  const dispatch = (name, event = {}) => {
    let task
    const take = promise => { task = promise }
    handlers.get(name)({ ...event, waitUntil: take, respondWith: take })
    return task
  }
  return { dispatch, entries, precached, claimed: () => claimed, activated: () => activated }
}

test('précache uniquement les ressources déclarées et conserve le build précédent', async () => {
  const oldAsset = scope + 'assets/index-ABCD0000.js'
  const caches = [['autre-application', new Map()], [prefix + 'ancien', new Map()],
    [prefix + 'v1', new Map([[oldAsset, new Response('ancien module')]])]]
  const w = await worker(() => assert.fail('Ressource déclarée absente du cache'), caches)
  await w.dispatch('install')
  assert.deepEqual(w.precached.map(request => request.url), [asset, offline, 'pwa/retry.js', 'favicon.svg'].map(path => scope + path))
  assert.ok(w.precached.every(request => request.credentials === 'omit' && request.redirect === 'error'))
  assert.equal(w.activated(), false)
  await w.dispatch('message', { data: 'activate-update', source: { url: origin + '/ailleurs' } })
  assert.equal(w.activated(), false)
  await w.dispatch('message', { data: 'activate-update', source: { url: scope } })
  assert.equal(w.activated(), true)
  await w.dispatch('activate')
  assert.equal(w.claimed(), true)
  assert.deepEqual([...w.entries.keys()], ['autre-application', prefix + 'v1', prefix + 'v2'])
  const response = await w.dispatch('fetch', { request: { url: oldAsset, method: 'GET', mode: 'cors' } })
  assert.equal(await response.text(), 'ancien module')
})

test('le repli HTML est limité aux navigations publiques hors réseau', async () => {
  const w = await worker(async () => { throw new Error('Hors réseau') })
  await w.dispatch('install')
  const navigate = (url, overrides) => w.dispatch('fetch', {
    request: { url, method: 'GET', mode: 'navigate', destination: 'document', ...overrides },
  })
  for (const path of ['', 'actualites/un-article']) {
    assert.equal(await (await navigate(scope + path)).text(), scope + offline)
  }
  for (const path of ['api/v1/content/site', 'api/v1/content/articles?q=fixture', 'api/v1/auth/google/callback', '?code=fixture', 'mon-compte', 'admin',
    'profil/123', 'reinitialiser-mot-de-passe', 'actualites/fichier.pdf', 'pwa/retry.js']) {
    assert.equal(navigate(scope + path), undefined, path)
  }
  assert.equal(navigate('https://autre.test/demo/'), undefined)
  assert.equal(navigate(scope, { method: 'POST' }), undefined)
  assert.equal(navigate(scope, { destination: '' }), undefined)
  assert.equal(navigate(scope + 'actualites/un-article', { mode: 'cors' }), undefined)
  assert.equal(navigate(scope + asset + '?session=fixture', { mode: 'cors' }), undefined)
})
