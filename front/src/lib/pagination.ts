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

export function parsePageNumber(value: string, totalPages: number) {
  if (!/^\d+$/.test(value)) return null
  const page = Number(value)
  return Number.isSafeInteger(page) && page >= 1 && page <= totalPages ? page : null
}
