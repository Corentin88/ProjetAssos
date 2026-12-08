import { useId, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Archive, ChevronDown, Layers } from 'lucide-react'
import { publicContent } from '../../lib/contentStore'
import { categoryGroupLabels, expandedCategoryGroup, groupCategories } from '../../lib/categoryOrganization'
import type { ExpandableCategoryGroup } from '../../lib/categoryOrganization'
import type { Category } from '../../types'
import { CategoryVisualMark } from './CategoryVisualMark'

export const articleResultsHash = '#resultats-articles'

export function articleCategoryLink(category?: string, filters?: URLSearchParams) {
  const params = new URLSearchParams(filters)
  params.delete('page')
  params.delete('avancee')
  params.delete('categorie')
  params.delete('groupe')
  if (category) params.set('cat', category)
  else params.delete('cat')
  return { pathname: '/actualites', search: params.toString(), hash: articleResultsHash }
}

const groupButtons = [
  { group: 'SECTIONS', Icon: Layers },
  { group: 'ARCHIVES', Icon: Archive },
] as const
const buttonBase = 'inline-flex min-h-11 max-w-full items-center gap-2 rounded-full border px-4 py-2 font-bold [overflow-wrap:anywhere]'

export function ArticleCategories({ active = '', filters, home = false }: {
  active?: string
  filters?: URLSearchParams
  home?: boolean
}) {
  const navigate = useNavigate()
  const id = useId()
  const [homeGroup, setHomeGroup] = useState<ExpandableCategoryGroup | null>(null)
  const activeCategory = publicContent.categories.find(category => category.id === active)
  const open = home ? homeGroup : expandedCategoryGroup(filters?.get('groupe') ?? null, activeCategory?.navigationGroup)
  const used = home ? new Set(publicContent.articles.flatMap(article => article.categorieIds)) : null
  const groups = groupCategories(publicContent.categories.filter(category =>
    !used || category.navigationGroup === 'INDEPENDENT' || used.has(category.id)))

  const toggle = (group: ExpandableCategoryGroup) => {
    const next = open === group ? null : group
    if (home) {
      setHomeGroup(next)
      return
    }
    // L'URL restaure le panneau au retour d'un article, sans changer les critères ni la page.
    const params = new URLSearchParams(filters)
    params.set('groupe', next?.toLowerCase() ?? 'ferme')
    navigate({ search: params.toString() }, { state: { preserveArticleListScroll: true } })
  }

  const categoryLink = (category?: Category, secondary = false) => {
    const selected = active === (category?.id ?? '')
    return <li key={category?.id ?? 'all'} className="min-w-0 max-w-full">
      <Link to={articleCategoryLink(category?.id, filters)} aria-current={selected ? 'true' : undefined}
        className={`${buttonBase} ${selected ? 'border-forest bg-forest text-white' :
          `border-line text-forest hover:bg-leaf-pale ${secondary ? 'bg-sand' : 'bg-white'}`}`}>
        <CategoryVisualMark visual={category?.visual} />
        <span className="min-w-0">{category?.nom ?? 'Tous les articles'}</span>
      </Link>
    </li>
  }

  return <nav aria-label="Catégories des articles">
    <ul className="flex flex-wrap gap-2">
      {categoryLink()}
      {groupButtons.map(({ group, Icon }) => <li key={group} className="max-w-full">
        <button type="button" aria-expanded={open === group} aria-controls={`${id}-${group}`}
          onClick={() => toggle(group)}
          className={`${buttonBase} text-forest hover:bg-leaf-pale ${open === group ? 'border-forest bg-leaf-pale' : 'border-line bg-white'}`}>
          <Icon aria-hidden="true" className="size-5 shrink-0" />
          {categoryGroupLabels[group]}
          <ChevronDown aria-hidden="true" className={`size-4 shrink-0 ${open === group ? 'rotate-180' : ''}`} />
        </button>
      </li>)}
      {groups.INDEPENDENT.map(category => categoryLink(category))}
    </ul>
    {groupButtons.map(({ group }) => <div key={group} id={`${id}-${group}`} hidden={open !== group}
      className="mt-2 border-l-2 border-line py-1 pl-3">
      {groups[group].length ? <ul className="flex flex-wrap gap-2">
        {groups[group].map(category => categoryLink(category, true))}
      </ul> : <p className="text-sm text-mist">Aucune catégorie à afficher.</p>}
    </div>)}
  </nav>
}
