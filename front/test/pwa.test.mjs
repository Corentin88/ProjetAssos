import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { isAppleMobile, isStandalone, observeInstallation } from '../src/lib/pwa-install.ts'
import { isModuleLoadError, mayReload, observeWorkerUpdates, precacheAdministration } from '../src/lib/pwa-update.ts'
import { precacheGroups } from '../pwa/build.ts'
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
const adminAssets = ['assets/AdminLayout-ABCD5678.js', 'assets/RichBlockEditor-ABCD9012.css']
const prefix = 'projetassos-pwa:/demo/:'
const offline = 'pwa/offline.html'

async function worker(fetch, initialCaches = []) {
  const handlers = new Map()
  const entries = new Map(initialCaches)
  const precached = []
  let claimed = false
  let activated = false
  runInNewContext((await read('../pwa/service-worker.js', 'utf8'))
    .replace('__PWA_CONFIG__', JSON.stringify({ version: 'v2', assets: [asset], admin: adminAssets })), {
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
        return {
          addAll: async requests => {
            precached.push(...requests)
            for (const request of requests) entries.get(name).set(request.url, new Response(request.url))
          },
          match: async url => entries.get(name).get(url)?.clone(),
        }
      },
      keys: async () => [...entries.keys()],
      delete: async name => entries.delete(name),
      match: async (url, { cacheName }) => entries.get(cacheName)?.get(url)?.clone(),
    },
  })

  const waits = []
  const dispatch = (name, event = {}) => {
    let response, wait
    handlers.get(name)({ ...event, waitUntil: promise => { wait = promise; waits.push(promise) }, respondWith: promise => { response = promise } })
    return response ?? wait
  }
  return { dispatch, entries, precached, waits, claimed: () => claimed, activated: () => activated }
}

test('précache uniquement les ressources déclarées et conserve le build précédent', async () => {
  const oldAsset = scope + 'assets/index-ABCD0000.js'
  const oldLogo = scope + 'favicon.svg'
  const caches = [['autre-application', new Map()], [prefix + 'ancien', new Map()],
    [prefix + 'v1', new Map([[oldAsset, new Response('ancien module')], [oldLogo, new Response('ancien logo')]])]]
  const w = await worker(() => assert.fail('Ressource déclarée absente du cache'), caches)
  await w.dispatch('install')
  // Les modules d'administration ne font pas partie du précache des visiteurs.
  assert.deepEqual(w.precached.map(request => request.url), [asset, offline, 'pwa/retry.js', 'pwa/capsc-logo.webp'].map(path => scope + path))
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
  const logo = await w.dispatch('fetch', { request: { url: oldLogo, method: 'GET', mode: 'cors' } })
  assert.equal(await logo.text(), 'ancien logo')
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

test('les modules d’administration ne sont mis en cache que pour une fenêtre d’administrateur du site', async () => {
  const fetched = []
  const w = await worker(async request => { fetched.push(request.url); return new Response('réseau') })
  await w.dispatch('install')
  const cached = () => [...w.entries.get(prefix + 'v2').keys()].filter(url => url.includes('ABCD5678') || url.includes('ABCD9012'))
  await w.dispatch('message', { data: 'precache-admin', source: { url: 'https://autre.test/demo/' } })
  await Promise.all(w.waits)
  assert.deepEqual(cached(), [])
  await w.dispatch('message', { data: 'precache-admin', source: { url: scope + '#/admin' } })
  await Promise.all(w.waits)
  assert.deepEqual(cached(), adminAssets.map(path => scope + path))
  const requests = w.precached.filter(request => cached().includes(request.url))
  assert.ok(requests.every(request => request.credentials === 'omit' && request.redirect === 'error'))
  // Servis depuis le cache : aucun accès réseau, et une nouvelle demande ne les télécharge pas à nouveau.
  const response = await w.dispatch('fetch', { request: { url: scope + adminAssets[0], method: 'GET', mode: 'cors' } })
  assert.equal(await response.text(), scope + adminAssets[0])
  await Promise.all(w.waits)
  assert.deepEqual(fetched, [])
  assert.equal(w.precached.length, 6)
})

test('un module d’administration chargé par la page déclenche la mise en cache de tout le groupe', async () => {
  const w = await worker(async request => new Response('réseau ' + request.url))
  await w.dispatch('install')
  const response = await w.dispatch('fetch', { request: { url: scope + adminAssets[1], method: 'GET', mode: 'cors' } })
  assert.equal(await response.text(), 'réseau ' + scope + adminAssets[1])
  await Promise.all(w.waits)
  for (const path of adminAssets) assert.ok(w.entries.get(prefix + 'v2').has(scope + path), path)
})

test('le précache public exclut l’administration et ses dépendances propres, et les polices .woff', () => {
  const chunk = (fileName, moduleIds, { imports = [], dynamicImports = [], css = [], assets = [], isEntry = false } = {}) =>
    [fileName, { type: 'chunk', fileName, isEntry, moduleIds, imports, dynamicImports, viteMetadata: { importedCss: new Set(css), importedAssets: new Set(assets) } }]
  const asset = fileName => [fileName, { type: 'asset', fileName }]
  const bundle = Object.fromEntries([
    chunk('assets/index-AAAAAAAA.js', ['/app/src/main.tsx'], {
      isEntry: true, css: ['assets/index-BBBBBBBB.css'],
      dynamicImports: ['assets/ArticleDetail-CCCCCCCC.js', 'assets/AdminLayout-DDDDDDDD.js', 'assets/Dashboard-EEEEEEEE.js'],
    }),
    chunk('assets/ArticleDetail-CCCCCCCC.js', ['/app/src/pages/public/ArticleDetail.tsx'], { imports: ['assets/format-FFFFFFFF.js'] }),
    chunk('assets/AdminLayout-DDDDDDDD.js', ['C:\\app\\src\\components\\layout\\AdminLayout.tsx'], { imports: ['assets/format-FFFFFFFF.js'] }),
    chunk('assets/Dashboard-EEEEEEEE.js', ['/app/src/pages/admin/Dashboard.tsx'], {
      imports: ['assets/AdminLayout-DDDDDDDD.js'], dynamicImports: ['assets/RichBlockEditor-GGGGGGGG.js'],
    }),
    chunk('assets/RichBlockEditor-GGGGGGGG.js', ['/app/src/components/admin/RichBlockEditor.tsx'], { css: ['assets/RichBlockEditor-HHHHHHHH.css'] }),
    chunk('assets/format-FFFFFFFF.js', ['/app/src/lib/format.ts']),
    asset('assets/index-BBBBBBBB.css'), asset('assets/RichBlockEditor-HHHHHHHH.css'), asset('assets/leaflet-IIIIIIII.css'),
    asset('assets/font-latin-JJJJJJJJ.woff2'), asset('assets/font-latin-KKKKKKKK.woff'), asset('pwa/offline.html'),
  ])
  assert.deepEqual(precacheGroups(bundle), {
    assets: ['assets/ArticleDetail-CCCCCCCC.js', 'assets/font-latin-JJJJJJJJ.woff2', 'assets/format-FFFFFFFF.js',
      'assets/index-AAAAAAAA.js', 'assets/index-BBBBBBBB.css', 'assets/leaflet-IIIIIIII.css'],
    admin: ['assets/AdminLayout-DDDDDDDD.js', 'assets/Dashboard-EEEEEEEE.js', 'assets/RichBlockEditor-GGGGGGGG.js', 'assets/RichBlockEditor-HHHHHHHH.css'],
  })
})

test('la fenêtre d’administrateur demande une seule fois la mise en cache à chaque worker qui la contrôle', () => {
  const messages = []
  const worker = name => ({ postMessage: message => messages.push([name, message]) })
  const workers = Object.assign(new EventTarget(), { controller: null })
  // Première visite : aucune demande perdue, elle part quand le worker prend le contrôle (un seul écouteur).
  precacheAdministration(workers)
  precacheAdministration(workers)
  assert.deepEqual(messages, [])
  workers.controller = worker('v1')
  workers.dispatchEvent(new Event('controllerchange'))
  assert.deepEqual(messages, [['v1', 'precache-admin']])
  precacheAdministration(workers)
  workers.controller = worker('v2')
  precacheAdministration(workers)
  assert.deepEqual(messages, [['v1', 'precache-admin'], ['v2', 'precache-admin']])
})

test('reconnaît un module chargé à la demande devenu introuvable, et seulement lui', () => {
  for (const message of ['Failed to fetch dynamically imported module: https://a.test/assets/Dashboard-ABCD1234.js',
    'error loading dynamically imported module: https://a.test/assets/x.js', 'Importing a module script failed.',
    'Unable to preload CSS for /assets/RichBlockEditor-ABCD1234.css']) {
    assert.equal(isModuleLoadError(new TypeError(message)), true, message)
  }
  assert.equal(isModuleLoadError(new Error('Cannot read properties of undefined')), false)
  assert.equal(isModuleLoadError('Failed to fetch dynamically imported module'), false)
})
