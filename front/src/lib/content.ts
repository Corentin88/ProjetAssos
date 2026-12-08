import { useRef } from 'react'
import { useToast } from '../hooks/useToast'
import type { Article, Block, Category, CategoryNavigationGroup, CategoryVisual, LibraryDocument, LibraryImage, LibraryPdf, Media, MediaFolder } from '../types'
import type { CategoryArrangement } from './categoryOrganization'
import { ApiError, apiUrl, authErrorMessage, protectedRequest } from './auth'
import { setContent, setContentError, useDbVersion } from './contentStore'
import { clearProtectedImages } from './protectedImages'
import type { ContentSnapshot } from './contentStore'
import { imageTransferTimeoutMs } from './imageFiles'
import { useResource } from './community'

type Scope = 'public' | 'admin'
const requests = { public: 0, admin: 0 }
const current: Record<Scope, Promise<ContentSnapshot | undefined> | undefined> = { public: undefined, admin: undefined }
const loadedAt = { public: 0, admin: 0 }

export function ensureContent(scope: Scope) {
  if (current[scope]) return current[scope]
  if (Date.now() - loadedAt[scope] >= 15_000) return loadContent(scope)
}

export function loadContent(scope: Scope) {
  const revision = ++requests[scope]
  const task = (async () => {
    try {
      const data = scope === 'admin'
        ? await protectedRequest<ContentSnapshot>('/admin/content?metadata=1')
        : await fetch(apiUrl('/content'), { signal: AbortSignal.timeout(20000) }).then(async response => {
          if (!response.ok) throw new Error()
          return await response.json() as ContentSnapshot
        })
      if (revision === requests[scope]) {
        loadedAt[scope] = Date.now()
        setContent(scope, data)
        return data
      }
    } catch (error) {
      if (revision !== requests[scope]) return
      loadedAt[scope] = 0
      if (scope === 'admin' && error instanceof ApiError && [401, 403].includes(error.status)) setContent('admin')
      setContentError(scope)
    } finally {
      if (revision === requests[scope]) current[scope] = undefined
    }
  })()
  current[scope] = task
  return task
}

export type AdminArticleRow = Pick<Article, 'id' | 'statut' | 'titre' | 'auteurLabel' | 'updatedAt' |
  'publishedAt' | 'programmeAt' | 'coverMediaId' | 'categorieIds' | 'misEnAvant'> & {
  firstImageMediaId: string | null
  hasPendingVersion: boolean
}

export type AdminArticlePage = {
  articles: AdminArticleRow[]
  totals: Record<Article['statut'], number>
  total: number
  page: number
  limit: number
  pages: number
}

export type PublishedArticleOption = Pick<Article, 'id' | 'titre' | 'positionCarrousel'>
export const publishedArticleOptionsPath = '/admin/content/articles/options'

export function useAdminArticle(id?: string) {
  const version = useDbVersion()
  const { data: article, status: httpStatus, error, refresh } = useResource<Article>(
    id ? `/admin/content/articles/${encodeURIComponent(id)}` : undefined, true, { version, keepDataOnError: true },
  )
  const status = article ? 'found' : !id ? 'none' : (httpStatus === 400 || httpStatus === 404) ? 'missing' : error ? 'error' : 'checking'
  return { article, status, error, refresh }
}

export function clearAdminContent() {
  requests.admin += 1
  current.admin = undefined
  loadedAt.admin = 0
  clearProtectedImages()
  setContent('admin')
}

async function mutate<T>(path: string, method: string, body?: object, timeoutMs?: number) {
  const result = await protectedRequest<T>(`/admin/content${path}`, method, body, false, timeoutMs)
  await refreshAfterAdminChange()
  return result
}

export function refreshAfterAdminChange() {
  // La prochaine navigation publique recharge l’instantané, sans le transférer à chaque action admin.
  requests.public += 1
  current.public = undefined
  loadedAt.public = 0
  return loadContent('admin')
}

type ArticleInput = Pick<Article, 'titre' | 'blocks' | 'categorieIds' | 'tagIds' | 'coverMediaId' | 'authorNameFormat' | 'editorialDate'>
function articlePayload(input: ArticleInput) {
  return {
    ...input,
    // Le parcours historique est inclus dans les blocs transmis par l’éditeur.
    trail: null,
    blocks: input.blocks.map(({ type, text, url, mediaId, alt, decorative, items, slides, pdf, document, trail, visibility, mapSettings, location, viewPdf, downloadPdf, format }: Block) => ({
      type, text: format?.richText ? undefined : text, url, mediaId, alt: decorative ? '' : alt, decorative,
      items: format?.richItems ? undefined : items?.filter(item => item.trim() !== ''),
      format,
      slides: slides?.map(slide => slide.decorative ? { ...slide, alt: '' } : slide), pdf, trail, visibility, mapSettings, location, viewPdf, downloadPdf,
      document: document && { title: document.title, description: document.description,
        items: document.items.map(({ mediaId, title, description }) => ({ mediaId, title, description })) },
    })),
  }
}

export function preparePdfVisual(id: string) {
  return protectedRequest<Media>(`/admin/content/media/${id}/pdf-visual`, 'POST')
}

export async function saveArticle(input: ArticleInput, id?: string, condition?: { expectedRevision?: string; draftId?: string }) {
  // La réponse d’écriture est disponible avant l’actualisation, pour solder le brouillon mémoire sans attendre le réseau.
  const result = await protectedRequest<Article>(id ? `/admin/content/articles/${id}` : '/admin/content/articles',
    id ? 'PATCH' : 'POST', { ...articlePayload(input), ...condition })
  void refreshAfterAdminChange()
  return result
}

type Action = 'publish' | 'schedule' | 'cancel-schedule' | 'unpublish' | 'discard-work' |
  'trash' | 'restore-draft' | 'restore-published' | 'delete'

export function saveCarousel(articleIds: string[], displaySeconds: number) {
  return mutate<void>('/carousel', 'PATCH', { articleIds, displaySeconds })
}

export function articleAction(id: string, action: Action, options?: { at?: string; confirmed?: boolean; expectedRevision?: string }) {
  return mutate<Article | { deleted: true }>(`/articles/${id}/actions`, 'POST', { action, ...options })
    .then(result => 'deleted' in result ? null : result)
}

export function saveClassification(kind: 'categories' | 'tags', nom: string, id?: string,
  visual?: CategoryVisual | null, defaultCoverMediaId?: string | null,
  navigation?: { navigationGroup: CategoryNavigationGroup; expectedNavigationRevision?: string }) {
  return mutate<Category>(`/classification/${kind}${id ? `/${id}` : ''}`, id ? 'PATCH' : 'POST', {
    nom, visual, defaultCoverMediaId, ...navigation,
  })
}

export function saveCategoryOrganization(arrangement: CategoryArrangement, expectedRevision: string) {
  return mutate<void>('/classification/category-organization', 'PATCH', { ...arrangement, expectedRevision })
}
export function saveMediaClassification(id: string, categorieIds: string[], tagIds: string[]) {
  return mutate<void>(`/media/${id}/classification`, 'PATCH', { categorieIds, tagIds })
}

export function deleteClassification(kind: 'categories' | 'tags', id: string) {
  return mutate(`/classification/${kind}/${id}`, 'DELETE', { confirmed: true })
}

export function createMediaFolder(nom: string, parentId?: string) {
  return protectedRequest<MediaFolder>('/admin/content/media-folders', 'POST', { nom, parentId })
}

export function uploadMedia(image: File, nom: string, alt: string, folderId?: string, decorative?: boolean) {
  const form = new FormData()
  form.set('image', image)
  form.set('nom', nom)
  form.set('alt', decorative ? '' : alt)
  if (decorative) form.set('decorative', 'true')
  return protectedRequest<LibraryImage>(`/admin/content/media${folderId ? `?folderId=${folderId}` : ''}`, 'POST', form, false, imageTransferTimeoutMs)
}

export const pdfTransferTimeoutMs = 5 * 60_000

export function uploadPdf(file: File, nom: string, folderId?: string) {
  const form = new FormData()
  const typedFile = !file.type || file.type === 'application/octet-stream' ? new Blob([file], { type: 'application/pdf' }) : file
  form.set('file', typedFile, file.name)
  form.set('nom', nom)
  return protectedRequest<LibraryPdf>(`/admin/content/media/pdf${folderId ? `?folderId=${folderId}` : ''}`, 'POST', form, false, pdfTransferTimeoutMs)
}

export function uploadDocument(file: File, nom: string, folderId?: string) {
  const form = new FormData()
  form.set('file', file)
  form.set('nom', nom)
  return protectedRequest<LibraryDocument>(`/admin/content/media/document${folderId ? `?folderId=${folderId}` : ''}`, 'POST', form, false, 60_000)
}

export function replaceMedia(id: string, image: File) {
  const form = new FormData()
  form.set('image', image)
  return mutate(`/media/${id}/replace`, 'POST', form, imageTransferTimeoutMs)
}

export function saveMediaMetadata(id: string, nom: string, alt: string, decorative?: boolean) {
  return mutate(`/media/${id}`, 'PATCH', { nom, alt: decorative ? '' : alt, decorative })
}

export function removeMedia(id: string) {
  return mutate(`/media/${id}`, 'DELETE')
}

export function useContentAction() {
  const active = useRef(false)
  const { toast } = useToast()
  return async (action: () => Promise<void>) => {
    if (active.current) return
    active.current = true
    try {
      await action()
    } catch (error) {
      toast(authErrorMessage(error), 'erreur')
      // Contenu supprimé ou modifié entre-temps par un autre administrateur : l'instantané local est
      // périmé. Un seul rechargement, déclenché par l'échec, aligne l'écran sur l'état réel.
      if (error instanceof ApiError && (error.status === 404 || error.status === 409)) void loadContent('admin')
    } finally {
      active.current = false
    }
  }
}
