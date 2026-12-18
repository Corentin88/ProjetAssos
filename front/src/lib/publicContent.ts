// ============================================================
// Contenu public découpé : données communes du site, accueil, liste paginée avec
// recherche côté serveur, détail d’un article. Chaque ressource est mise en cache par chemin :
// - une requête en cours est partagée entre ses lecteurs (pas de doublon) ;
// - une ressource lue depuis moins de 15 s n’est pas redemandée ; au-delà, elle reste affichée
//   pendant sa revalidation (l’API répond 304 si elle n’a pas changé) ;
// - une réponse n’est enregistrée que sous son propre chemin : une ancienne réponse de recherche
//   ne peut jamais remplacer le résultat d’un critère plus récent.
// ============================================================
import { useEffect, useSyncExternalStore } from 'react'
import type { Article, ArticleSuggestion, Category, Media, Tag } from '../types'
import type { PageTexts } from './pageTexts'
import { apiUrl } from './auth'
import { updatePublicContent } from './contentStore'
import { validCivilDay } from './article-date'
import { articleSortSelection } from './articleSearchParams'

export const siteContentPath = '/content/site'
export const homeContentPath = '/content/home'
export const articleContentPath = (slug: string) => `/content/articles/${encodeURIComponent(slug)}`
export const suggestionsPath = (articleId: string) => `/articles/${encodeURIComponent(articleId)}/suggestions`
export const associationPath = '/association'
/** Bannière de l'accueil : chargée avec l'accueil, pour ne pas décaler la page à son arrivée. */
export const homeBannerPath = '/home-banner'

/** Carte d’article publiée : métadonnées et extrait, sans les blocs du contenu. */
export type ArticleSummary = Pick<Article, 'id' | 'slug' | 'titre' | 'auteurId' | 'auteurLabel' | 'createdAt' |
  'publishedAt' | 'coverMediaId' | 'categorieIds' | 'tagIds' | 'positionCarrousel'> & {
  firstImageMediaId: string | null
  /** Début du premier paragraphe (220 caractères), comme l’ancien extrait calculé par le navigateur. */
  extrait: string
  /** Carrousel de l’accueil : premier paragraphe entier. */
  apercu?: string
}

export type SiteContent = {
  categories: Category[]
  tags: Tag[]
  usedCategoryIds: string[]
  years: string[]
  defaultArticleCoverId: string | null
  /** Textes de présentation des pages publiques, valeurs par défaut comprises. */
  pageTexts: PageTexts
  medias: Media[]
}
export type HomeContent = { recents: ArticleSummary[]; carrousel: ArticleSummary[]; featuredSeconds: number; medias: Media[] }
export type ArticlesPage = { articles: ArticleSummary[]; total: number; page: number; pages: number; limit: number; medias: Media[] }
export type ArticleContent = { article: Article; medias: Media[] }
export type SuggestionsContent = { articles: ArticleSuggestion[]; medias: Media[] }

/** Longueur maximale d'une recherche acceptée par l'API (unités UTF-16, comme `maxLength`). */
export const longueurMaxRecherche = 255

/**
 * Recherche ramenée à la limite de l'API, sans couper un caractère codé sur deux unités UTF-16 :
 * la saisie, le collage et les adresses existantes ne provoquent jamais de refus 400.
 */
export function borneRecherche(texte: string) {
  if (texte.length <= longueurMaxRecherche) return texte
  const coupe = texte.slice(0, longueurMaxRecherche)
  return /[\uD800-\uDBFF]$/.test(coupe) ? coupe.slice(0, -1) : coupe
}

/**
 * Chemin de la liste publique pour les paramètres d’URL de la page Actualités. Seuls les critères
 * utiles sont transmis, sous une forme normalisée : deux URL équivalentes partagent la même ressource.
 * `q` peut être fourni séparément (saisie différée).
 */
export function articlesListPath(params: URLSearchParams, q = params.get('q') ?? '') {
  const query = new URLSearchParams()
  // Même ordre que la normalisation de l'adresse : texte borné puis espaces retirés (comme l'API).
  const text = borneRecherche(q).trim()
  if (text) query.set('q', text)
  // Les identifiants ou années hors format ne correspondent à aucun article : la liste reste vide,
  // comme avec l’ancien filtrage du navigateur, sans dépasser les longueurs acceptées par l’API.
  const annee = params.get('annee')
  if (annee) query.set('annee', annee.slice(0, 10))
  const du = validCivilDay(params.get('du'))
  const au = validCivilDay(params.get('au'))
  if (du) query.set('du', du)
  if (au) query.set('au', au)
  const cat = params.get('cat') ?? params.get('categorie')
  if (cat) query.set('cat', cat.slice(0, 100))
  const tag = params.get('tag')
  if (tag) query.set('tag', tag.slice(0, 100))
  const { tri, ordre } = articleSortSelection(params)
  if (tri !== 'date') query.set('tri', tri)
  if (ordre !== 'decroissant') query.set('ordre', ordre)
  const page = Number(params.get('page'))
  // L’API ramène une page trop grande à la dernière page existante.
  if (Number.isSafeInteger(page) && page > 1) query.set('page', String(Math.min(page, 1_000_000)))
  const search = query.toString()
  return `/content/articles${search ? `?${search}` : ''}`
}

// ------------------------------------------------------------
// Cache des ressources publiques
// ------------------------------------------------------------
const freshMs = 15_000
const maxEntries = 60

type Entry = {
  data?: unknown
  failed: boolean
  status?: number
  loadedAt: number
  task?: Promise<void>
  /** Numéro de la dernière requête : une requête abandonnée (invalidation) ne s’enregistre pas. */
  request: number
  readers: number
  usedAt: number
}

const entries = new Map<string, Entry>()
let version = 0
let clock = 0
const listeners = new Set<() => void>()

function emit() {
  version += 1
  listeners.forEach(listener => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function entryFor(path: string) {
  let entry = entries.get(path)
  if (!entry) {
    entry = { failed: false, loadedAt: 0, request: 0, readers: 0, usedAt: 0 }
    entries.set(path, entry)
  }
  entry.usedAt = ++clock
  return entry
}

/** Borne la mémoire : les ressources les moins récemment lues, sans lecteur ni requête, sont oubliées. */
function prune() {
  if (entries.size <= maxEntries) return
  const removable = [...entries].filter(([, entry]) => !entry.readers && !entry.task).sort((a, b) => a[1].usedAt - b[1].usedAt)
  for (const [path] of removable.slice(0, entries.size - maxEntries)) entries.delete(path)
}

class PublicContentError extends Error {
  constructor(readonly status?: number) { super('Contenu public indisponible') }
}

/** Charge une ressource si elle est absente ou périmée (`force` : toujours). */
export function loadPublic(path: string, force = false): Promise<void> {
  const entry = entryFor(path)
  if (entry.task) return entry.task
  if (!force && !entry.failed && entry.data !== undefined && Date.now() - entry.loadedAt < freshMs) return Promise.resolve()
  const request = ++entry.request
  const task = (async () => {
    try {
      // Revalidation HTTP standard : l’API répond 304 quand l’ETag n’a pas changé.
      const response = await fetch(apiUrl(path), { signal: AbortSignal.timeout(20_000) })
      if (!response.ok) throw new PublicContentError(response.status)
      const data = await response.json() as { medias?: Media[] }
      if (request !== entry.request) return
      // Les médias (et données communes) sont enregistrés avant la ressource qui les référence.
      if (path === siteContentPath) {
        const site = data as SiteContent
        updatePublicContent({ categories: site.categories, tags: site.tags, usedCategoryIds: site.usedCategoryIds,
          years: site.years, defaultArticleCoverId: site.defaultArticleCoverId }, site.medias)
      } else if (data.medias?.length) updatePublicContent({}, data.medias)
      Object.assign(entry, { data, failed: false, status: response.status, loadedAt: Date.now() })
    } catch (error) {
      if (request !== entry.request) return
      const status = error instanceof PublicContentError ? error.status : undefined
      // Un échec transitoire conserve la dernière réponse ; un 404 signifie que le contenu n’est plus publié.
      Object.assign(entry, { failed: true, status, loadedAt: 0, data: status === 404 ? undefined : entry.data })
    } finally {
      if (request === entry.request) entry.task = undefined
      emit()
      prune()
    }
  })()
  entry.task = task
  emit()
  return task
}

/** Après une écriture d’administration : toutes les ressources publiques sont relues à leur prochain usage. */
export function invalidatePublicContent() {
  for (const [path, entry] of entries) {
    entry.loadedAt = 0
    if (entry.task) {
      // La réponse en cours peut précéder l’écriture : elle est abandonnée au profit d’une nouvelle lecture.
      entry.request += 1
      entry.task = undefined
    }
    if (entry.readers) void loadPublic(path)
  }
}

/** Revalide les ressources actuellement affichées (retour sur l’onglet, minuterie de la liste). */
export function revalidatePublicContent() {
  for (const [path, entry] of entries) if (entry.readers) void loadPublic(path)
}

export type PublicResource<T> = {
  data?: T
  /** Échec sans donnée affichable. */
  error: boolean
  status?: number
  loading: boolean
  retry: () => void
}

/** Lecture réactive d’une ressource publique ; elle est chargée (ou revalidée) au montage et à chaque changement de chemin. */
export function usePublicResource<T>(path: string | undefined): PublicResource<T> {
  useSyncExternalStore(subscribe, () => version)
  useEffect(() => {
    if (!path) return
    const entry = entryFor(path)
    entry.readers += 1
    void loadPublic(path)
    return () => { entry.readers -= 1 }
  }, [path])
  const entry = path ? entries.get(path) : undefined
  const data = entry?.data as T | undefined
  return {
    data,
    error: Boolean(entry?.failed && data === undefined),
    status: entry?.status,
    loading: Boolean(path) && data === undefined && !entry?.failed,
    retry: () => { if (path) void loadPublic(path, true) },
  }
}

/**
 * Plusieurs ressources lues ensemble (chargées en parallèle). Les ressources `optional` sont attendues
 * jusqu'à leur réponse, mais leur échec ne rend pas la page indisponible.
 */
export function usePublicResources(required: string[], optional: string[] = []) {
  useSyncExternalStore(subscribe, () => version)
  const paths = [...required, ...optional]
  const key = paths.join('\n')
  useEffect(() => {
    const list = key.split('\n').filter(Boolean)
    const read = list.map(path => entryFor(path))
    read.forEach(entry => { entry.readers += 1 })
    list.forEach(path => { void loadPublic(path) })
    return () => read.forEach(entry => { entry.readers -= 1 })
  }, [key])
  const states = required.map(path => entries.get(path))
  const settled = optional.every(path => {
    const entry = entries.get(path)
    return entry?.data !== undefined || Boolean(entry?.failed)
  })
  return {
    ready: settled && states.every(entry => entry?.data !== undefined),
    failed: states.some(entry => entry?.failed && entry.data === undefined),
    retry: () => paths.forEach(path => { if (entries.get(path)?.failed) void loadPublic(path, true) }),
  }
}

/** Données communes déjà chargées (catégories, tags, années…), sinon undefined. */
export function siteContent() {
  return entries.get(siteContentPath)?.data as SiteContent | undefined
}
