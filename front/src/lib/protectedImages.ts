import { ApiError, protectedRequest } from './auth'

/*
 * Images d'administration chargées par fetch avec le jeton d'accès (miniatures et fichiers de la médiathèque).
 * Les chemins sont versionnés (?v=date de mise à jour) : un même chemin désigne toujours le même contenu.
 * Les octets déjà reçus sont donc réutilisés pendant la session, sans nouvelle requête, par exemple au retour
 * sur une page déjà vue de la médiathèque. Le cache est borné et vidé dès que le compte, le rôle ou l'état
 * de la session change (clearAdminContent). Le cache HTTP du navigateur, lui, revalide chaque image
 * auprès de l'API (Cache-Control: private, no-cache + ETag), qui contrôle à nouveau les droits.
 */
const maxEntries = 300 // miniatures uniquement
const images = new Map<string, Promise<Blob>>()

function fetchImage(path: string): Promise<Blob> {
  return protectedRequest<Blob>(path, 'GET', undefined, true).catch(async (error: unknown) => {
    // Quota dépassé pour cette image seulement : une nouvelle tentative après le délai indiqué par l'API.
    if (!(error instanceof ApiError) || error.status !== 429) throw error
    await new Promise(resolve => setTimeout(resolve, Math.min(60, Math.max(1, error.retryAfter)) * 1000))
    return protectedRequest<Blob>(path, 'GET', undefined, true)
  })
}

export function loadProtectedImage(path: string) {
  // Seules les miniatures (quelques dizaines de Ko) sont gardées en mémoire : 300 entrées restent sous
  // une dizaine de Mo. Les fichiers originaux (jusqu'à 10 Mio) passent par le cache HTTP revalidé.
  if (!/\/thumbnail\?/.test(path)) return fetchImage(path)
  const cached = images.get(path)
  if (cached) {
    // Ordre d'insertion = ordre d'utilisation : l'entrée redevient la plus récente.
    images.delete(path)
    images.set(path, cached)
    return cached
  }
  // Une nouvelle version d'un média (remplacement : ?v= différent) rend les précédentes inutiles :
  // elles ne seront plus jamais demandées, on libère leur mémoire tout de suite.
  const base = path.slice(0, path.indexOf('?'))
  for (const key of images.keys()) if (key.startsWith(`${base}?`)) images.delete(key)
  const loading = fetchImage(path)
  images.set(path, loading)
  // Un échec n'est pas conservé : l'image pourra être redemandée plus tard.
  loading.catch(() => { if (images.get(path) === loading) images.delete(path) })
  while (images.size > maxEntries) images.delete(images.keys().next().value!)
  return loading
}

export function clearProtectedImages() {
  images.clear()
}
