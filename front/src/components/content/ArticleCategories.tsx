import { Link } from 'react-router-dom'
import { publicContent } from '../../lib/contentStore'
import { publishedArticles } from '../../lib/selectors'
import { CategoryVisualMark } from './CategoryVisualMark'

export const articleResultsHash = '#resultats-articles'

export function articleCategoryLink(category?: string, filters?: URLSearchParams) {
  const params = new URLSearchParams(filters)
  params.delete('page')
  params.delete('avancee')
  params.delete('categorie')
  if (category) params.set('cat', category)
  else params.delete('cat')
  return { pathname: '/actualites', search: params.toString(), hash: articleResultsHash }
}

export function ArticleCategories({ active = '', filters }: {
  active?: string
  filters?: URLSearchParams
}) {
  const used = new Set(publishedArticles().flatMap(article => article.categorieIds))
  const categories = publicContent.categories.filter(category => used.has(category.id))
  if (!categories.length) return null
  return <nav aria-label="Catégories des articles">
    <ul className="flex flex-wrap gap-2">
      {[{ id: '', nom: 'Tous les articles', visual: null }, ...categories].map(({ id, nom, visual }) => (
        <li key={id} className="max-w-full">
          <Link to={articleCategoryLink(id, filters)} aria-current={active === id ? 'true' : undefined}
            className={`inline-flex min-h-11 max-w-full items-center gap-2 rounded-full border px-4 py-2 font-bold [overflow-wrap:anywhere] ${
              active === id ? 'border-forest bg-forest text-white' : 'border-line bg-white text-forest hover:bg-leaf-pale'
            }`}><CategoryVisualMark visual={visual} />{nom}</Link>
        </li>
      ))}
    </ul>
  </nav>
}
