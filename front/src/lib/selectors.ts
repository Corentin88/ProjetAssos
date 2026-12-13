import type { Article, Block, Media } from '../types'
import { db, publicContent, publicMedia, recalledMedia } from './contentStore'

// ------------------------------------------------------------
// Sélecteurs de lecture (helpers réutilisables). La recherche, les filtres et le tri des articles
// publics sont effectués par l’API (GET /content/articles).
// ------------------------------------------------------------

/** Version actuellement visible publiquement d'un article (§20) */
export function publicBlocks(article: Article): Block[] {
  return article.publicSnapshot ?? article.blocks
}

export function getCategory(id: string) {
  return db.categories.find((c) => c.id === id)
}
export function getTag(id: string) {
  return db.tags.find((t) => t.id === id)
}
export function getMedia(id: string | null | undefined): Media | undefined {
  if (!id) return undefined
  return publicMedia(id)
    ?? db.medias.find((m) => m.id === id)
    ?? recalledMedia(id)
}

/** Visuel d'un article : couverture choisie > première image de l'article >
 *  visuel par défaut (§22) */
export function resolveArticleCover(
  coverMediaId: string | null,
  blocks: Block[],
  defaultCoverId = publicContent.defaultArticleCoverId,
) {
  const articleMedia = getMedia(coverMediaId) ?? getMedia(firstArticleImage(blocks))
  if (articleMedia) return { media: articleMedia, isDefaultCover: false }

  const media = getMedia(defaultCoverId)
  return { media, isDefaultCover: Boolean(media) }
}

export function firstArticleImage(blocks: Block[]) {
  for (const block of blocks) {
    if (block.type === 'image' && block.mediaId) return block.mediaId
    if (block.type === 'carrousel' && block.slides?.length) return block.slides[0].mediaId
  }
}

export function articleExcerpt(blocks: Block[]) {
  return blocks.find(block => block.type === 'paragraphe' && block.text)?.text?.slice(0, 220) ?? ''
}

/** Libellé public de l’auteur, calculé par l’API selon le format choisi (§17). */
export function articleAuthorLabel(article: Pick<Article, 'auteurLabel'>): string {
  return article.auteurLabel || 'Utilisateur supprimé'
}
