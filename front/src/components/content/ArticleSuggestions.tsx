import { Link } from 'react-router-dom'
import type { ArticleSuggestion } from '../../types'
import { formatArticleDate } from '../../lib/article-date'
import { imageSizes } from '../../lib/assets'
import { ArticleListVisual } from './ArticleListVisual'

export function ArticleSuggestions({ articles, from, previous }: {
  articles: ArticleSuggestion[]
  from?: string
  previous: string
}) {
  if (!articles.length) return null
  return <section id="articles-suggeres" tabIndex={-1} aria-labelledby="titre-suggestions" className="mt-8 min-w-0">
    <h2 id="titre-suggestions" className="text-xl text-forest">À lire également</h2>
    {articles.length > 1 && <p className={`mt-1 text-xs text-mist ${articles.length === 2 ? 'min-[364px]:hidden' : 'sm:hidden'}`}>
      Faites défiler les articles horizontalement.
    </p>}
    <ul className="mt-3 flex snap-x gap-3 overflow-x-auto pb-2 sm:grid sm:grid-cols-4" aria-labelledby="titre-suggestions">
      {articles.map(article => <li key={article.id} className="w-40 shrink-0 snap-start sm:w-auto sm:min-w-0">
        <Link to={`/actualites/${article.slug}`} state={{ from, previous }}
          className="article-navigation-link carte-hover block h-full overflow-hidden rounded-xl border border-line bg-white focus-visible:outline-offset-[-3px]">
          <ArticleListVisual article={article} className="aspect-video w-full" sizes={imageSizes.suggestion} />
          <div className="p-2">
            <h3 className="line-clamp-2 min-h-[2.5rem] break-words text-sm font-bold leading-5 text-forest">{article.titre}</h3>
            <time className="text-xs text-mist" dateTime={article.publishedAt}>{formatArticleDate(article.publishedAt)}</time>
          </div>
        </Link>
      </li>)}
    </ul>
  </section>
}
