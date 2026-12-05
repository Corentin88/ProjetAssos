import { useEffect, useRef, useState } from 'react'
import { useToast } from '../hooks/useToast'
import type { Article, Block, Category, CategoryVisual, LibraryDocument, LibraryImage, LibraryPdf, Media, MediaFolder } from '../types'
import { ApiError, apiUrl, authErrorMessage, protectedRequest } from './auth'
import { db, setContent, setContentError, useDbVersion } from './contentStore'
import { clearProtectedImages } from './protectedImages'
import type { ContentSnapshot } from './contentStore'
import { imageTransferTimeoutMs } from './imageFiles'

type Scope = 'public' | 'admin'
const requests = { public: 0, admin: 0 }
const current: Record<Scope, Promise<void> | undefined> = { public: undefined, admin: undefined }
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
        ? await protectedRequest<ContentSnapshot>('/admin/content')
        : await fetch(apiUrl('/content'), { signal: AbortSignal.timeout(20000) }).then(async response => {
          if (!response.ok) throw new Error()
          return await response.json() as ContentSnapshot
        })
      if (revision === requests[scope]) {
        loadedAt[scope] = Date.now()
        setContent(scope, data)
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

/*
 * Un article absent de l'instantané d'administration peut avoir été créé depuis son chargement
 * (cache de 15 s), par exemple par un autre administrateur. Avant de conclure à son absence, on
 * recharge l'instantané une seule fois par identifiant et par instantané : une requête déjà en cours
 * est réutilisée, et un identifiant déjà vérifié sur l'instantané courant n'en déclenche pas d'autre.
 * L'absence est alors définitive (article inexistant ou supprimé), sans boucle ni requêtes répétées.
 */
const adminChecks = new Map<string, number>()

async function refreshAdminFor(id: string) {
  if (current.admin) await current.admin
  if (db.articles.some(article => article.id === id)) return
  if (adminChecks.get(id) === loadedAt.admin && loadedAt.admin) return
  await loadContent('admin')
  adminChecks.set(id, loadedAt.admin)
}

export function useAdminArticle(id?: string) {
  useDbVersion()
  const article = id ? db.articles.find(item => item.id === id) : undefined
  const [checkedId, setCheckedId] = useState<string>()
  const missing = Boolean(id && !article)
  useEffect(() => {
    if (!id || !missing) return
    let alive = true
    void refreshAdminFor(id).finally(() => { if (alive) setCheckedId(id) })
    return () => { alive = false }
  }, [id, missing])
  const status: 'found' | 'checking' | 'missing' | 'none' =
    article ? 'found' : !id ? 'none' : checkedId === id ? 'missing' : 'checking'
  return { article, status }
}

export function clearAdminContent() {
  requests.admin += 1
  current.admin = undefined
  loadedAt.admin = 0
  adminChecks.clear()
  clearProtectedImages()
  setContent('admin')
}

async function mutate<T>(path: string, method: string, body?: object, timeoutMs?: number) {
  const result = await protectedRequest<T>(`/admin/content${path}`, method, body, false, timeoutMs)
  await Promise.all([loadContent('public'), loadContent('admin')])
  return result
}

type ArticleInput = Pick<Article, 'titre' | 'blocks' | 'categorieIds' | 'tagIds' | 'coverMediaId' | 'authorNameFormat'>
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

export function saveArticle(input: ArticleInput, id?: string) {
  return mutate<Article>(id ? `/articles/${id}` : '/articles', id ? 'PATCH' : 'POST', articlePayload(input))
}

type Action = 'publish' | 'schedule' | 'cancel-schedule' | 'unpublish' | 'discard-work' |
  'trash' | 'restore-draft' | 'restore-published' | 'delete'

export function saveCarousel(articleIds: string[], displaySeconds: number) {
  return mutate<void>('/carousel', 'PATCH', { articleIds, displaySeconds })
}

export function articleAction(id: string, action: Action, options?: { at?: string; confirmed?: boolean }) {
  return mutate<Article | { deleted: true }>(`/articles/${id}/actions`, 'POST', { action, ...options })
    .then(result => 'deleted' in result ? null : result)
}

export function saveClassification(kind: 'categories' | 'tags', nom: string, id?: string, visual?: CategoryVisual | null) {
  return mutate<Category>(`/classification/${kind}${id ? `/${id}` : ''}`, id ? 'PATCH' : 'POST', { nom, visual })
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
