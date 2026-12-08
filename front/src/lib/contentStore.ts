// ============================================================
// Magasin des contenus reçus de l’API (articles, classements, médias, réglages d’accueil).
// Aucune donnée fictive : sans réponse de l’API, les listes restent vides et `contentStatus`
// indique « loading » ou « error », que l’interface affiche explicitement (ContentGate).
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
}

const emptyContent = (): ContentSnapshot => ({
  articles: [], trashCount: 0, categories: [], categoryOrganizationRevision: undefined, tags: [], medias: [], defaultArticleCoverId: null, featuredSeconds: defaultFeaturedSeconds,
})

/** Contenu public (instantané anonyme), utilisé par les pages publiques même pour un administrateur. */
export const publicContent = emptyContent()
let adminContent: ContentSnapshot | null = null

/**
 * Instantané courant : contenu d’administration s’il est chargé, sinon contenu public.
 * Les tableaux sont remplacés à chaque chargement, puis parfois modifiés sur place :
 * les useMemo qui les lisent dépendent donc de useDbVersion(), pas de leur référence.
 */
export const db: ContentSnapshot = emptyContent()

export const contentStatus = { public: 'loading', admin: 'loading' } as Record<'public' | 'admin', 'loading' | 'ready' | 'error'>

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

export function setContent(scope: 'public' | 'admin', data?: ContentSnapshot) {
  if (scope === 'admin') adminContent = data ?? null
  else if (data) Object.assign(publicContent, data)
  if (scope === 'admin' && !data) selectedMedia.clear()
  contentStatus[scope] = data ? 'ready' : 'loading'
  Object.assign(db, adminContent ?? publicContent)
  emit()
}

export function setContentError(scope: 'public' | 'admin') {
  if (contentStatus[scope] !== 'ready') contentStatus[scope] = 'error'
  // La liste paginée se recharge même lorsque l’instantané admin conserve ses dernières métadonnées.
  emit()
}
