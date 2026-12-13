// ============================================================
// Magasin des contenus reçus de l’API (articles, classements, médias, réglages d’accueil).
// Aucune donnée fictive : sans réponse de l’API, les listes restent vides et l’interface affiche
// explicitement le chargement ou l’erreur (ContentGate).
// Le contenu public n’est plus un instantané unique : les données communes (catégories, tags,
// années) et les médias des réponses publiques découpées sont rassemblés ici (publicContent.ts).
// ============================================================
import { useSyncExternalStore } from 'react'
import type { Article, Category, Media, Tag } from '../types'
import { defaultFeaturedSeconds } from './homeBanner'

export type ContentSnapshot = {
  articles: Article[]
  trashCount?: number
  categories: Category[]
  categoryOrganizationRevision?: string
  tags: Tag[]
  medias: Media[]
  defaultArticleCoverId: string | null
  featuredSeconds: number
  /** Public : catégories contenant au moins un article publié (filtre de l’accueil). */
  usedCategoryIds?: string[]
  /** Public : années civiles (Europe/Paris) des articles publiés, de la plus récente à la plus ancienne. */
  years?: string[]
}

const emptyContent = (): ContentSnapshot => ({
  articles: [], trashCount: 0, categories: [], categoryOrganizationRevision: undefined, tags: [], medias: [], defaultArticleCoverId: null, featuredSeconds: defaultFeaturedSeconds,
})

/** Contenu public (données anonymes), utilisé par les pages publiques même pour un administrateur. */
export const publicContent = emptyContent()
let adminContent: ContentSnapshot | null = null

/**
 * Instantané courant : contenu d’administration s’il est chargé, sinon contenu public.
 * Les tableaux sont remplacés à chaque chargement, puis parfois modifiés sur place :
 * les useMemo qui les lisent dépendent donc de useDbVersion(), pas de leur référence.
 */
export const db: ContentSnapshot = emptyContent()

export const contentStatus = { admin: 'loading' } as Record<'admin', 'loading' | 'ready' | 'error'>

// Médias publics reçus avec les réponses découpées (site, accueil, liste, article, suggestions) :
// une réponse ne transporte que les médias qu’elle affiche, l’index les rend disponibles à getMedia.
const publicMediaIndex = new Map<string, Media>()

export function publicMedia(id: string | null | undefined) {
  return id ? publicMediaIndex.get(id) : undefined
}

// Médias choisis dans le sélecteur de médiathèque, absents de l’instantané tant que l’article n’est pas enregistré.
const selectedMedia = new Map<string, Media>()

export function rememberMedia(media: Media) {
  selectedMedia.set(media.id, media)
}

export function recalledMedia(id: string) {
  return selectedMedia.get(id)
}

// ------------------------------------------------------------
// Réactivité : chaque changement incrémente la version et notifie React (useSyncExternalStore).
// ------------------------------------------------------------
let version = 0
const listeners = new Set<() => void>()

function emit() {
  version += 1
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useDb(): ContentSnapshot {
  useSyncExternalStore(subscribe, () => version)
  return db
}

/** Version du contenu : à utiliser en dépendance des useMemo qui lisent `db`. */
export function useDbVersion(): number {
  useSyncExternalStore(subscribe, () => version)
  return version
}

export function setContent(scope: 'admin', data?: ContentSnapshot) {
  adminContent = data ?? null
  if (!data) selectedMedia.clear()
  contentStatus[scope] = data ? 'ready' : 'loading'
  Object.assign(db, adminContent ?? publicContent)
  emit()
}

/** Intègre une réponse publique : données communes éventuelles et médias qu’elle référence. */
export function updatePublicContent(patch: Partial<ContentSnapshot>, medias: Media[] = []) {
  for (const media of medias) publicMediaIndex.set(media.id, media)
  Object.assign(publicContent, patch, medias.length ? { medias: [...publicMediaIndex.values()] } : {})
  if (!adminContent) Object.assign(db, publicContent)
  emit()
}

export function setContentError(scope: 'admin') {
  if (contentStatus[scope] !== 'ready') contentStatus[scope] = 'error'
  // La liste paginée se recharge même lorsque l’instantané admin conserve ses dernières métadonnées.
  emit()
}
