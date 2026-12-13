import type { Category, Media } from '../types'

type CoverInput = {
  coverMediaId: string | null
  firstImageMediaId?: string | null
  categorieIds: string[]
}

export function resolveArticleListCover(
  article: CoverInput,
  findCategory: (id: string) => Category | undefined,
  findMedia: (id: string) => Media | undefined,
  hasIcon: (id: string) => boolean,
  defaultCoverId: string | null,
) {
  // L’API présente les catégories par nom puis identifiant. Cet ordre déjà visible départage les couvertures.
  const categories = article.categorieIds.map(findCategory)
  const photos = [article.coverMediaId, article.firstImageMediaId, ...categories.map(category => category?.defaultCoverMediaId)]
  for (const id of photos) {
    const media = id ? findMedia(id) : undefined
    if (media) return { media }
  }

  for (const category of categories) {
    const visual = category?.visual
    if (visual?.icon && hasIcon(visual.icon)) return { visual }
    if (visual?.mediaId) {
      const pictogram = findMedia(visual.mediaId)
      if (pictogram) return { pictogram }
    }
  }

  const media = defaultCoverId ? findMedia(defaultCoverId) : undefined
  return { media, isDefaultCover: Boolean(media) }
}
