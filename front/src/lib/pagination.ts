export function paginationItems(page: number, totalPages: number, compact = false): (number | '…')[] {
  if (!compact && totalPages <= 7) return Array.from({ length: totalPages }, (_, index) => index + 1)

  const numbers = [...new Set([1, page - 1, page, page + 1, totalPages])]
    .filter(number => number >= 1 && number <= totalPages)
    .sort((a, b) => a - b)
  const items: (number | '…')[] = []
  numbers.forEach((number, index) => {
    const gap = number - numbers[index - 1]
    if (gap === 2) items.push(number - 1)
    if (gap > 2) items.push('…')
    items.push(number)
  })
  return items
}

/** Métadonnées communes des listes paginées par l'API. */
export interface PageInfo {
  total: number
  page: number
  limit: number
  pages: number
}

export const PAGE_SIZES = [10, 20, 50, 100] as const
export const DEFAULT_PAGE_SIZE = 20

/** Page lue dans l'adresse : toute valeur invalide revient à la première page. */
export function readPage(value: string | null) {
  return value && /^[1-9]\d{0,6}$/.test(value) ? Math.min(Number(value), 1_000_000) : 1
}

/** Taille lue dans l'adresse, limitée aux choix proposés. */
export function readPageSize(value: string | null) {
  const size = Number(value)
  return (PAGE_SIZES as readonly number[]).includes(size) ? size : DEFAULT_PAGE_SIZE
}

/** Plage affichée, par exemple « 21 à 40 sur 154 ». */
export function pageRange(info: PageInfo, count: number) {
  const first = info.total ? (info.page - 1) * info.limit + 1 : 0
  return { first, last: info.total ? first + count - 1 : 0 }
}

/**
 * Prochaine adresse d'une liste : changer un filtre, une recherche ou la taille
 * ramène à la première page ; les valeurs vides et la page 1 sont omises.
 */
export function nextListParams(current: URLSearchParams, key: string, value: string) {
  const next = new URLSearchParams(current)
  if (key !== 'page') next.delete('page')
  if (value && !(key === 'page' && value === '1')) next.set(key, value)
  else next.delete(key)
  return next
}

export function parsePageNumber(value: string, totalPages: number) {
  if (!/^\d+$/.test(value)) return null
  const page = Number(value)
  return Number.isSafeInteger(page) && page >= 1 && page <= totalPages ? page : null
}
