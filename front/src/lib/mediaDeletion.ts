export type SelectedMedia = { id: string; nom: string }
export type RefusedMedia = SelectedMedia & { reason: string; gone: boolean }

/** Motif lisible d'un refus, d'après le statut HTTP de l'erreur (ApiError du client). */
export function refusalReason(error: unknown) {
  const status = typeof error === 'object' && error !== null && 'status' in error ? error.status : undefined
  if (status === 409) return 'il est utilisé dans un contenu'
  if (status === 404) return 'il n’existe plus'
  if (status === 401 || status === 403) return 'session expirée ou droits insuffisants'
  if (status === 0) return 'serveur injoignable'
  return 'erreur inattendue'
}

/**
 * Supprime les médias l'un après l'autre avec l'endpoint de suppression individuelle : chaque suppression garde
 * ses propres contrôles serveur (droits, références, transaction, fichiers et aperçus). Un refus n'interrompt pas
 * les suivantes ; seuls les médias réellement supprimés sont retournés dans `deleted`.
 */
export async function deleteSequentially(items: SelectedMedia[], remove: (id: string) => Promise<unknown>,
  onProgress?: (done: number) => void) {
  const deleted: SelectedMedia[] = []
  const refused: RefusedMedia[] = []
  for (const [index, item] of items.entries()) {
    onProgress?.(index)
    try {
      await remove(item.id)
      deleted.push(item)
    } catch (error) {
      const gone = typeof error === 'object' && error !== null && 'status' in error && error.status === 404
      refused.push({ ...item, reason: refusalReason(error), gone })
    }
  }
  return { deleted, refused }
}

const count = (value: number, singular: string, plural: string) => `${value} ${value > 1 ? plural : singular}`

/** Bilan, par exemple « 3 médias supprimés. 1 média conservé : « carte.gpx » (il est utilisé dans un contenu). » */
export function deletionSummary({ deleted, refused }: { deleted: SelectedMedia[]; refused: RefusedMedia[] }) {
  const parts = deleted.length || !refused.length ? [`${count(deleted.length, 'média supprimé', 'médias supprimés')}.`] : []
  if (refused.length)
    parts.push(`${count(refused.length, 'média conservé', 'médias conservés')} : ${refused.map(item => `« ${item.nom} » (${item.reason})`).join(', ')}.`)
  return parts.join(' ')
}
