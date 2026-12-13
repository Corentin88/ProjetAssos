/** Résolution des ressources statiques (images) compatible avec
 *  un déploiement sous préfixe (import.meta.env.BASE_URL). */
export function asset(path: string): string {
  const base = import.meta.env.BASE_URL || '/'
  return `${base}${path.replace(/^\//, '')}`
}

/** URL d'un fichier média de la médiathèque.
 *  Les fichiers importés pendant la session (object URLs) sont laissés tels quels. */
export function mediaUrl(file: string): string {
  if (file.startsWith('/media/')) return apiUrl(file)
  if (file.startsWith('/admin/content/media/')) return file
  if (file.startsWith('blob:') || file.startsWith('data:') || file.startsWith('http')) return file
  return asset(`images/${file}`)
}

/** Largeurs des déclinaisons WebP produites par l'API (back/src/content/image-variants.ts). */
const variantWidths = [360, 768, 1200]

/**
 * Tailles d'affichage des images publiques, pour l'attribut `sizes` : le navigateur choisit la plus
 * petite déclinaison suffisante pour cette largeur et la densité de l'écran.
 */
export const imageSizes = {
  /** Cartes d'articles : une colonne sur mobile, deux puis trois dans la grille de 80 rem. */
  carte: '(min-width: 1280px) 400px, (min-width: 640px) 50vw, 100vw',
  /** Visuel du carrousel de l'accueil : un peu plus de la moitié de la largeur à partir de 768 px. */
  carrousel: '(min-width: 1280px) 650px, (min-width: 768px) 52vw, 100vw',
  /** Suggestions : 10 rem sur mobile, quatre colonnes dans l'article ensuite. */
  suggestion: '(min-width: 928px) 210px, (min-width: 640px) 25vw, 160px',
  /** Couverture d'un article : largeur de la colonne de lecture (56 rem au plus). */
  couverture: '(min-width: 928px) 864px, calc(100vw - 2rem)',
  /** Image ou carrousel dans le corps d'un article (colonne de lecture moins ses marges). */
  article: '(min-width: 928px) 792px, calc(100vw - 4rem)',
  /** Photographies de la bannière d'accueil : moitié de la bannière à partir de 768 px. */
  banniere: '(min-width: 1280px) 620px, (min-width: 768px) 50vw, 100vw',
  /** Pictogrammes et marques de catégorie. */
  pictogramme: '80px',
} as const

/**
 * Attributs d'une image publique adaptés à sa taille d'affichage. `srcSet` propose les déclinaisons
 * plus étroites que l'original, puis l'image à sa largeur réelle (aucune image n'est agrandie) :
 * jusqu'à 1 200 px, son réencodage WebP (l'API sert l'original s'il n'est pas plus léger) ; au-delà,
 * l'original, pour garder la pleine qualité sur les grands écrans à haute densité. L'original seul
 * est utilisé pour une image animée (une déclinaison serait fixe), de dimensions inconnues ou hors du
 * contenu public.
 */
export function responsiveImage(media: { file: string; largeur?: number; animated?: boolean }, sizes: string) {
  const src = mediaUrl(media.file)
  const match = /^\/media\/([0-9a-f-]{36})\?(.*)$/i.exec(media.file)
  const width = media.largeur ?? 0
  if (!match || media.animated || !width) return { src }
  const [, id, version] = match
  const variant = (size: number) => apiUrl(`/media/${id}/variants/${size}?${version}`)
  // Plus petite largeur prévue qui contient l'image : son réencodage à sa propre largeur.
  const container = variantWidths.find(size => size >= width)
  const srcSet = [
    ...variantWidths.filter(size => size < width).map(size => `${variant(size)} ${size}w`),
    `${container ? variant(container) : src} ${width}w`,
  ].join(', ')
  return { src, srcSet, sizes }
}
import { apiUrl } from './auth'

