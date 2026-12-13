import type { Category, CategoryNavigationGroup } from '../types'

export const categoryGroups = ['SECTIONS', 'ARCHIVES', 'INDEPENDENT'] as const
export type ExpandableCategoryGroup = Exclude<CategoryNavigationGroup, 'INDEPENDENT'>
export type CategoryArrangement = Record<CategoryNavigationGroup, string[]>

export const categoryGroupLabels: Record<CategoryNavigationGroup, string> = {
  SECTIONS: 'Sections',
  ARCHIVES: 'Archives',
  INDEPENDENT: 'Catégories indépendantes',
}

export function groupCategories(categories: readonly Category[]) {
  const groups: Record<CategoryNavigationGroup, Category[]> = { SECTIONS: [], ARCHIVES: [], INDEPENDENT: [] }
  for (const category of categories) groups[category.navigationGroup ?? 'SECTIONS'].push(category)
  for (const group of categoryGroups) groups[group].sort((a, b) => a.displayOrder - b.displayOrder)
  return groups
}

export function categoryArrangement(categories: readonly Category[]): CategoryArrangement {
  const groups = groupCategories(categories)
  return {
    SECTIONS: groups.SECTIONS.map(category => category.id),
    ARCHIVES: groups.ARCHIVES.map(category => category.id),
    INDEPENDENT: groups.INDEPENDENT.map(category => category.id),
  }
}

export function moveCategory(arrangement: CategoryArrangement, id: string, from: CategoryNavigationGroup,
  to: CategoryNavigationGroup, position = arrangement[to].length): CategoryArrangement {
  if (!arrangement[from].includes(id)) return arrangement
  const source = arrangement[from].filter(item => item !== id)
  const target = from === to ? source : [...arrangement[to]]
  target.splice(position, 0, id)
  return { ...arrangement, [from]: source, [to]: target }
}

export function expandedCategoryGroup(token: string | null, active?: CategoryNavigationGroup): ExpandableCategoryGroup | null {
  if (token === 'sections') return 'SECTIONS'
  if (token === 'archives') return 'ARCHIVES'
  if (token === 'ferme') return null
  return active === 'SECTIONS' || active === 'ARCHIVES' ? active : null
}
