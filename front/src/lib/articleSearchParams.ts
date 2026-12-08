/** Les liens publiés avec « categorie » restent valides. « cat » est prioritaire si les deux sont présents. */
export function normaliserParametresArticles(params: URLSearchParams): URLSearchParams {
  const normalises = new URLSearchParams(params)
  const categorie = normalises.get('cat') ?? normalises.get('categorie')
  normalises.delete('categorie')
  if (categorie) normalises.set('cat', categorie)
  else normalises.delete('cat')
  return normalises
}

export const articleSortOptions = [
  { value: 'date-desc', label: 'Du plus récent au plus ancien', tri: 'date', ordre: 'decroissant' },
  { value: 'date-asc', label: 'Du plus ancien au plus récent', tri: 'date', ordre: 'croissant' },
  { value: 'title-asc', label: 'Titre : A → Z', tri: 'titre', ordre: 'croissant' },
  { value: 'title-desc', label: 'Titre : Z → A', tri: 'titre', ordre: 'decroissant' },
] as const

export function articleSortSelection(params: URLSearchParams) {
  const field = params.get('tri')
  const tri = field === 'titre' || field === 'auteur' ? field : 'date'
  const ordre = params.get('ordre') === 'croissant' ? 'croissant' : 'decroissant'
  const value = articleSortOptions.find(option => option.tri === tri && option.ordre === ordre)?.value ?? 'legacy-author'
  return { tri, ordre, value } as const
}

export function articleSortPatch(value: string) {
  const option = articleSortOptions.find(item => item.value === value)
  if (!option) return
  return {
    tri: option.tri === 'date' ? undefined : option.tri,
    ordre: option.ordre === 'decroissant' ? undefined : option.ordre,
  }
}
