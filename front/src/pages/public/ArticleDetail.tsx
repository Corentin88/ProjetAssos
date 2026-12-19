import { DecorationFrame } from '../../decorations/Decorations'
import { articleCategoryLink } from '../../components/content/ArticleCategories'
import { CategoryVisualMark } from '../../components/content/CategoryVisualMark'
import { useCurrentUser } from '../../lib/auth'
import type { Comment } from '../../types'
import { isDeletedComment, useResource } from '../../lib/community'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { ArrowLeft, CalendarDays, Eye, MessageCircle, User } from 'lucide-react'
import { articleContentPath, suggestionsPath, usePublicResource } from '../../lib/publicContent'
import type { ArticleContent, SuggestionsContent } from '../../lib/publicContent'
import {
  articleAuthorLabel,
  getCategory,
  getTag,
  publicBlocks,
  resolveArticleCover,
} from '../../lib/selectors'
import { articleDate, formatArticleDate } from '../../lib/article-date'
import { articleOrigin, previousArticle } from '../../lib/article-navigation'
import { formatNombre } from '../../lib/format'
import { imageSizes, responsiveImage } from '../../lib/assets'
import { ArticleNavigation, scrollToArticleAnchor } from '../../components/content/ArticleNavigation'
import { ArticleSuggestions } from '../../components/content/ArticleSuggestions'
import { siteName } from '../../lib/siteIdentity'
import { BlockRenderer } from '../../components/content/BlockRenderer'
import { NeutralArticleVisual } from '../../components/content/NeutralArticleVisual'
import { TrailDetails } from '../../components/content/TrailDetails'
import { CommentsSection } from '../../components/content/Comments'
import { Alert } from '../../components/ui/feedback'
import { Breadcrumb } from '../../components/ui/nav'
import { CategoryChip, TagChip } from '../../components/ui/misc'
import { buttonClasses } from '../../components/ui/form'
import { PageIntrouvable } from './ErrorPages'
import { ContentLoading, ContentUnavailable } from '../../components/content/ContentGate'
import { usePublicPageView } from '../../lib/traffic'
import { PausableContentImage } from '../../components/content/ContentImage'

/** Détail d'un article publié (§17) + commentaires (§28) */
export function ArticleDetail() {
  const { slug } = useParams()
  const location = useLocation()
  // Seul l’article demandé est chargé, avec ses médias (couverture, images, carrousels).
  const detail = usePublicResource<ArticleContent>(slug ? articleContentPath(slug) : undefined)
  const article = detail.data?.article
  usePublicPageView('ARTICLE', article?.id)
  const sessionUser = useCurrentUser()
  const comments = Boolean(article && article.commentsEnabled !== false)
  const thread = useResource<Comment[]>(comments && article ? `/articles/${article.id}/comments` : undefined, sessionUser?.statut === 'actif')
  const suggestions = usePublicResource<SuggestionsContent>(article ? suggestionsPath(article.id) : undefined)
  const page = useRef<HTMLDivElement>(null)
  const articleTitle = article?.titre
  useEffect(() => {
    if (!articleTitle) return
    const original = document.title
    document.title = `${articleTitle} | ${siteName}`
    return () => { document.title = original }
  }, [articleTitle])

  const articleId = article?.id
  useLayoutEffect(() => {
    const root = page.current
    const bar = root?.querySelector('[data-article-navigation]')
    if (!root || !bar) return
    const measure = () => root.style.setProperty('--article-nav-height', `${bar.getBoundingClientRect().height}px`)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(bar)
    return () => observer.disconnect()
  }, [articleId])
  const targetComment = location.hash.startsWith('#commentaire-') ? thread.data : undefined
  const targetSuggestions = location.hash === '#articles-suggeres' ? suggestions.data : undefined
  useEffect(() => {
    if (!articleId || !/^#(?:commentaire-[\w-]+|bloc-[\w-]+|parcours-gpx|commentaires-article|articles-suggeres)$/.test(location.hash)) return
    // HashRouter conserve l’ancre dans le fragment de sa propre route.
    const frame = requestAnimationFrame(() => scrollToArticleAnchor(location.hash.slice(1)))
    return () => cancelAnimationFrame(frame)
  }, [articleId, location.hash, targetComment, targetSuggestions])

  /** URL de la liste d'origine (critères, tri, pagination) transmise par les
   *  cartes d'articles : « Retour à la liste » ne perd aucun critère (§25) */
  const origine = articleOrigin(location.state?.from)
  const previous = previousArticle(location.state?.previous, location.pathname)
  const depuisAccueil = origine?.split(/[?#]/, 1)[0] === '/'
  const retourListe = depuisAccueil ? '/actualites' : (origine ?? '/actualites')
  const retourArticle = previous ? previous + '#articles-suggeres' : (origine ?? '/actualites')
  const backState = previous ? { from: origine } : { restoreArticleOrigin: Boolean(origine) }
  const backLabel = previous ? 'Retour à l’article précédent' : depuisAccueil ? 'Retour à l’accueil' : 'Retour aux actualités'

  if (!article) {
    if (detail.status === 404 || detail.status === 400) {
      return <PageIntrouvable description="Cet article n’existe pas ou n’est plus publié." actualites={retourListe} />
    }
    return detail.error ? <ContentUnavailable retry={detail.retry} /> : <ContentLoading label="Chargement de l’article…" />
  }

  const { media: cover, isDefaultCover } = resolveArticleCover(article.coverMediaId, publicBlocks(article))
  const auteur = article.auteurId ? { id: article.auteurId } : undefined
  const compteActif = sessionUser?.statut === 'actif'
  const nbCommentaires = thread.data?.filter(comment => !isDeletedComment(comment)).length ?? 0

  // Liens des tags/catégories préservent les filtres vers la liste
  const date = articleDate(article)
  return (
    // Une seule clé, portée par le conteneur : deux enfants frères partageant la même
    // clé empêchaient React de démonter l’ancienne barre, qui s’accumulait à chaque article.
    <div key={article.id} ref={page} data-article-page>
      <ArticleNavigation slug={article.slug} title={article.titre} back={retourArticle}
        backLabel={backLabel} backState={backState} comments={comments} />
    <article className="mx-auto max-w-4xl px-4 py-6 [overflow-wrap:anywhere] sm:py-8">
      <Breadcrumb
        items={[
          { label: 'Accueil', to: '/' },
          { label: 'Actualités', to: retourListe },
          { label: article.titre },
        ]}
      />

      {/* Statut de l'article pour les admins (version publiée / en préparation) */}
      {compteActif && sessionUser.role === 'administrateur' ? (
        <div className="mt-4">
          <Alert kind="info" title={article.publicSnapshot ? 'Article publié · Version en préparation' : 'Article publié'}>
            {article.publicSnapshot ? (
              <p>
                Une nouvelle version est en préparation dans l'administration. La version affichée
                ci-dessous est celle actuellement visible par le public.{' '}
                <Link to={`/admin/articles/${article.id}`} className="font-bold underline underline-offset-4">
                  Reprendre les modifications
                </Link>
              </p>
            ) : (
              <p>
                <Link to={`/admin/articles/${article.id}`} className="font-bold underline underline-offset-4">
                  Modifier cet article dans l'administration
                </Link>
              </p>
            )}
          </Alert>
        </div>
      ) : null}

      <header className="mt-6">
        <h1 id="titre-article" tabIndex={-1} className="text-forest no-underline">{article.titre}</h1>
        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-[0.9375rem] text-mist">
          <span className="inline-flex items-center gap-1.5">
            <User aria-hidden="true" className="h-4 w-4" />
            {auteur && compteActif ? (
                <Link to={`/profil/${auteur.id}`} className="font-bold underline underline-offset-4 hover:text-forest">
                  {articleAuthorLabel(article)}
                </Link>
            ) : (
              <span className="font-bold">{articleAuthorLabel(article)}</span>
            )}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <CalendarDays aria-hidden="true" className="h-4 w-4" />
            Publié le{' '}
            <time dateTime={date}>
              {formatArticleDate(date)}
            </time>
          </span>
          {article.viewCount !== undefined ? <span className="inline-flex items-center gap-1.5">
            <Eye aria-hidden="true" className="h-4 w-4" />
            {formatNombre(article.viewCount)} vues
          </span> : null}
          {comments && <span className="inline-flex items-center gap-1.5">
            <MessageCircle aria-hidden="true" className="h-4 w-4" />
            {nbCommentaires} {nbCommentaires === 1 ? 'commentaire' : 'commentaires'}
          </span>}
        </div>
      </header>

      <div className="relative mt-5 flex flex-col rounded-2xl">
        {/* Couverture : souvent l'élément le plus grand de la page (LCP), chargée immédiatement et en priorité. */}
        {cover ? (
          <PausableContentImage
            {...responsiveImage(cover, imageSizes.couverture)}
            fetchPriority="high"
            alt={cover.alt}
            animated={cover.animated}
            matchBackground={isDefaultCover}
            className={`w-full rounded-2xl border border-line ${isDefaultCover ? 'h-[clamp(11rem,55vw,18rem)]' : 'aspect-video sm:aspect-[2/1]'}
              ${cover.fromPdf || isDefaultCover ? 'bg-sand object-contain' : 'object-cover'}`}
          />
        ) : <NeutralArticleVisual className="h-24 w-full rounded-2xl border border-line sm:h-32" />}
        <DecorationFrame variant="featured" index={article.id.charCodeAt(article.id.length - 1)} />
      </div>

      <div className="mt-5 rounded-2xl border border-line bg-white p-4 sm:p-7 md:p-9">
        <BlockRenderer blocks={publicBlocks(article)} contentPath={`/articles/${article.id}`} />
        <div className="mt-8 border-t border-line pt-6">
          <h2 className="text-lg">Catégories et tags de l'article</h2>
          <ul className="mt-3 flex flex-wrap items-center gap-2" aria-label="Catégories et tags">
            {article.categorieIds.map((cid) => {
              const c = getCategory(cid)
              return c ? (
                <li key={cid}>
                  <CategoryChip to={articleCategoryLink(c.id)}><span className="inline-flex items-center gap-1.5"><CategoryVisualMark visual={c.visual} size="h-4 w-4" />{c.nom}</span></CategoryChip>
                </li>
              ) : null
            })}
            {article.tagIds.map((tid) => {
              const t = getTag(tid)
              return t ? (
                <li key={tid}>
                  <TagChip to={`/actualites?tag=${encodeURIComponent(t.id)}`}>#{t.nom}</TagChip>
                </li>
              ) : null
            })}
          </ul>
        </div>
      </div>

      {article.trail && <TrailDetails key={article.id} trail={article.trail} contentPath={`/articles/${article.id}`} />}
      <ArticleSuggestions articles={suggestions.data?.articles ?? []} from={origine} previous={location.pathname + location.search} />
      {comments && <div id="commentaires-article" tabIndex={-1}>
        <CommentsSection articleId={article.id} comments={thread.data} error={thread.error} refresh={thread.refresh} />
      </div>}

      <p className="mt-10">
        <Link
          to={retourArticle}
          state={backState}
          className={buttonClasses('secondaire')}
        >
          <ArrowLeft aria-hidden="true" className="h-5 w-5" />
          {backLabel}
        </Link>
      </p>
    </article>
    </div>
  )
}
