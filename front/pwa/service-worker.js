/*
 * Service worker de ProjetAssos : volontairement minimal.
 * - Précache : uniquement les fichiers statiques publics du build (liste injectée par pwa/build.ts), récupérés
 *   sans cookies. Aucune réponse de l'API ni aucune donnée personnelle n'est jamais mise en cache.
 * - Administration : ses modules (fichiers statiques, sans données) ne sont mis en cache que lorsqu'une fenêtre
 *   d'administrateur le demande ou en charge un : un visiteur ne les télécharge jamais. Une fois en cache, ils
 *   restent disponibles pour ce build, y compris après une mise à jour (voir « activate »).
 * - Navigation : réseau d'abord. Hors connexion, seules les pages publiques reçoivent la page de secours ;
 *   les pages de compte et d'administration échouent normalement.
 * - Mise à jour : jamais imposée. Le nouveau worker attend le message « activate-update » envoyé quand
 *   l'utilisateur l'accepte (voir src/lib/pwa-update.ts).
 * Les requêtes avec paramètres (`?…`) ou hors du périmètre de l'application ne sont pas interceptées.
 */
const { version, assets, admin } = __PWA_CONFIG__
const scope = new URL(self.registration.scope)
const cachePrefix = `projetassos-pwa:${scope.pathname}:`
const cacheName = cachePrefix + version
const offlinePage = new URL('pwa/offline.html', scope).href
const supportFiles = ['pwa/offline.html', 'pwa/retry.js', 'pwa/capsc-logo.webp']
const precache = new Set([...assets, ...supportFiles].map(path => new URL(path, scope).href))
const administration = new Set(admin.map(path => new URL(path, scope).href))
const staticRequest = url => new Request(url, { credentials: 'omit', cache: 'reload', redirect: 'error' })

let administrationCached
/** Met en cache tous les modules d'administration de ce build (une seule fois ; nouvel essai après un échec). */
function cacheAdministration() {
  administrationCached ??= (async () => {
    const cache = await caches.open(cacheName)
    const missing = []
    for (const url of administration) if (!await cache.match(url)) missing.push(url)
    if (missing.length) await cache.addAll(missing.map(staticRequest))
  })().catch(() => { administrationCached = undefined })
  return administrationCached
}

self.addEventListener('install', event => {
  // Les seules requêtes écrites dans Cache Storage sont publiques et sans cookies.
  event.waitUntil((async () => {
    const existed = await caches.has(cacheName)
    const cache = await caches.open(cacheName)
    try {
      await cache.addAll([...precache].map(staticRequest))
    } catch (error) {
      if (!existed) await caches.delete(cacheName)
      throw error
    }
  })())
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    // Une fenêtre restée sur le front précédent peut encore charger ses modules à la demande.
    // On conserve donc le cache immédiatement précédent ; les plus anciens sont supprimés.
    const old = (await caches.keys()).filter(name => name.startsWith(cachePrefix) && name !== cacheName)
    await Promise.all(old.slice(0, -1).map(name => caches.delete(name)))
    await self.clients.claim()
  })())
})

self.addEventListener('message', event => {
  if (!event.source?.url?.startsWith(scope.href)) return
  if (event.data === 'activate-update') event.waitUntil(self.skipWaiting())
  else if (event.data === 'precache-admin') event.waitUntil(cacheAdministration())
})

self.addEventListener('fetch', event => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== scope.origin || url.search || !url.pathname.startsWith(scope.pathname)) return

  const path = url.pathname.slice(scope.pathname.length)
  if (request.mode === 'navigate') {
    // Seules des entrées publiques de la SPA peuvent recevoir la page hors connexion.
    if (request.destination === 'document' && (path === '' ||
      /^(actualites(?:\/[\w-]+)?|association|contact|recherche|mentions-legales|confidentialite|accessibilite)\/?$/.test(path))) {
      event.respondWith(fetch(request).catch(async () => {
        const page = await caches.match(offlinePage, { cacheName })
        return page ?? Response.error()
      }))
    }
    return
  }

  if (precache.has(url.href)) {
    event.respondWith(caches.match(url.href, { cacheName }).then(response => response ?? fetch(request)))
  } else if (administration.has(url.href)) {
    event.respondWith(caches.match(url.href, { cacheName }).then(response => response ?? fetch(request)))
    event.waitUntil(cacheAdministration())
  } else if (path.startsWith('assets/') || path === 'favicon.svg') {
    // Servir aussi l'ancien logo aux fenêtres de la version précédente qui le référencent encore.
    event.respondWith((async () => {
      for (const name of await caches.keys()) {
        if (!name.startsWith(cachePrefix) || name === cacheName) continue
        const response = await caches.match(url.href, { cacheName: name })
        if (response) return response
      }
      return fetch(request)
    })())
  }
})
