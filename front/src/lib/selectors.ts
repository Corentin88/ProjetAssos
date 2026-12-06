import { articleDate, parisDay } from './article-date'
import type { Article, Block, Media } from '../types'
import { db, publicContent, recalledMedia } from './contentStore'

const ordreAuteurs = new Intl.Collator('fr', { sensitivity: 'accent' })

// ------------------------------------------------------------
// Sélecteurs de lecture (helpers réutilisables)
// ------------------------------------------------------------

/** Articles visibles publiquement (publiés uniquement) */
export function publishedArticles(): Article[] {
  return publicContent.articles
    .filter((a) => a.statut === 'publie')
    .sort((a, b) => articleDate(b).localeCompare(articleDate(a)) || a.id.localeCompare(b.id))
}

export function getArticleBySlug(slug: string): Article | undefined {
  return publicContent.articles.find((a) => a.slug === slug)
}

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
  return publicContent.medias.find((m) => m.id === id)
    ?? db.medias.find((m) => m.id === id)
    ?? recalledMedia(id)
}

/** Visuel d'un article : couverture choisie > première image de l'article >
 *  visuel par défaut (§22) */
export function articleCoverMediaId(article: Article, defaultCoverId = publicContent.defaultArticleCoverId): string | null {
  return article.coverMediaId ?? firstArticleImage(publicBlocks(article)) ?? defaultCoverId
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

// ----- Recherche et filtres des articles (§24) -----
export interface ArticleQuery {
  q?: string
  annee?: string
  du?: string
  au?: string
  categorieId?: string
  tagId?: string
  tri?: 'date' | 'titre' | 'auteur'
  ordre?: 'croissant' | 'decroissant'
}

function articleText(a: Article): string {
  return [
    a.titre,
    publicBlocks(a).flatMap((b) => [
      b.text, ...(b.items ?? []), b.trail?.name, b.trail?.description,
      b.location?.title, b.location?.address, b.location?.description,
    ]).join(' '),
    articleAuthorLabel(a),
    a.categorieIds.map((id) => getCategory(id)?.nom ?? '').join(' '),
    a.tagIds.map((id) => getTag(id)?.nom ?? '').join(' '),
  ]
    .join(' ')
    .toLowerCase()
}

export function searchArticles(query: ArticleQuery): Article[] {
  let list = publishedArticles()
  if (query.q && query.q.trim()) {
    const q = query.q.trim().toLowerCase()
    list = list.filter((a) => articleText(a).includes(q))
  }
  const { annee, du, au } = query
  if (annee || du || au) {
    list = list.filter(article => {
      const day = parisDay(articleDate(article))
      return (!annee || day.slice(0, 4) === annee) && (!du || day >= du) && (!au || day <= au)
    })
  }
  if (query.categorieId) {
    list = list.filter((a) => a.categorieIds.includes(query.categorieId!))
  }
  if (query.tagId) {
    list = list.filter((a) => a.tagIds.includes(query.tagId!))
  }
  const tri = query.tri ?? 'date'
  const ordre = query.ordre ?? 'decroissant'
  if (tri === 'date' && ordre === 'decroissant') return list
  const dir = ordre === 'croissant' ? 1 : -1
  return list.sort((a, b) => {
    const identifiants = a.id.localeCompare(b.id)
    if (tri === 'titre') return dir * a.titre.localeCompare(b.titre, 'fr') || identifiants
    if (tri === 'auteur')
      return dir * ordreAuteurs.compare(articleAuthorLabel(a), articleAuthorLabel(b)) || identifiants
    return dir * articleDate(a).localeCompare(articleDate(b)) || identifiants
  })
}

export function publishedYears(): string[] {
  return [...new Set(publishedArticles().map((a) => parisDay(articleDate(a)).slice(0, 4)))].sort((a, b) => Number(b) - Number(a))
}
