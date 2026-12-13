import type { Article } from '../../types'
import type { ArticleSummary } from '../../lib/publicContent'
import { resolveArticleListCover } from '../../lib/articleListCover'
import { imageSizes, responsiveImage } from '../../lib/assets'
import { db, publicContent, publicMedia } from '../../lib/contentStore'
import { firstArticleImage, getMedia, publicBlocks } from '../../lib/selectors'
import { categoryIcons } from './categoryIcons'
import { ContentImage } from './ContentImage'
import { NeutralArticleVisual } from './NeutralArticleVisual'

export function ArticleListVisual({ article, className, photoClassName = 'object-cover', admin = false, sizes = imageSizes.carte }: {
  article: Article | Pick<ArticleSummary, 'coverMediaId' | 'firstImageMediaId' | 'categorieIds'>
  className: string
  photoClassName?: string
  admin?: boolean
  /** Largeur affichée (attribut `sizes`) : choix de la déclinaison de l'image. */
  sizes?: string
}) {
  const snapshot = admin ? db : publicContent
  // Public : uniquement les médias reçus avec les réponses publiques (jamais ceux de l’administration).
  const findImage = (id: string) => admin ? db.medias.find(media => media.id === id) ?? getMedia(id) : publicMedia(id)
  const { media, visual, pictogram, isDefaultCover } = resolveArticleListCover(
    {
      ...article,
      firstImageMediaId: 'blocks' in article ? firstArticleImage(publicBlocks(article)) : article.firstImageMediaId,
    },
    id => snapshot.categories.find(category => category.id === id),
    findImage,
    id => categoryIcons.some(item => item.id === id),
    snapshot.defaultArticleCoverId,
  )
  const Icon = visual && categoryIcons.find(item => item.id === visual.icon)?.Icon

  if (media) {
    // Les listes utilisent un aperçu fixe. L’animation reste disponible dans le détail de l’article.
    return <ContentImage {...responsiveImage(media, sizes)} alt="" animated={media.animated} paused loading="lazy" matchBackground={isDefaultCover}
      className={`${className} ${media.fromPdf || isDefaultCover ? 'bg-sand object-contain' : photoClassName}`} />
  }
  if (Icon || pictogram) return <div aria-hidden="true" className={`grid place-items-center bg-leaf-pale text-forest ${className}`}>
    {Icon ? <Icon className="size-1/2 max-h-20 max-w-20" /> : pictogram &&
      <ContentImage {...responsiveImage(pictogram, imageSizes.pictogramme)} animated={pictogram.animated} paused loading="lazy" alt=""
        className="size-1/2 max-h-20 max-w-20 rounded-lg object-contain" />}
  </div>
  return <NeutralArticleVisual className={className} />
}
