import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { AssociationPage, Block, Comment, ContactMessage, UserNotification } from '../types'
import { ApiError, authErrorMessage, protectedRequest, request, useCurrentUser } from './auth'

export function useResource<T>(path: string | undefined, secure = false, {
  version = 0, keepDataOnError = false,
} = {}) {
  const user = useCurrentUser()
  const key = path && (!secure || user) ? `${secure ? user?.id : 'public'}:${path}` : undefined
  const revision = useRef(0)
  const activeKey = useRef(key)
  useLayoutEffect(() => {
    activeKey.current = key
    return () => { activeKey.current = undefined }
  }, [key])
  const [result, setResult] = useState<{ key: string; data?: T; error?: string; status?: number; updatedAt?: number }>()
  const refresh = useCallback(async () => {
    // Une opération terminée après un changement de filtre peut encore appeler l’ancien refresh.
    if (!key || !path || key !== activeKey.current) return
    const current = ++revision.current
    try {
      const data = await (secure ? protectedRequest<T>(path) : request<T>(path))
      if (current === revision.current && key === activeKey.current) setResult({ key, data, updatedAt: Date.now() })
    } catch (error) {
      if (current !== revision.current || key !== activeKey.current) return
      const status = error instanceof ApiError ? error.status : undefined
      setResult(previous => ({
        key, status, error: authErrorMessage(error),
        updatedAt: previous?.key === key ? previous.updatedAt : undefined,
        // Un échec transitoire de relecture ne démonte pas l’éditeur et préserve le brouillon en cours.
        data: keepDataOnError && previous?.key === key && ![401, 403, 404].includes(status ?? 0)
          ? previous.data : undefined,
      }))
    }
  }, [keepDataOnError, key, path, secure])
  useEffect(() => {
    void refresh()
    return () => { revision.current += 1 }
  }, [refresh, version])
  return { data: result?.key === key ? result?.data : undefined,
    error: result?.key === key ? result?.error : undefined,
    status: result?.key === key ? result?.status : undefined,
    updatedAt: result?.key === key ? result?.updatedAt : undefined, refresh }
}

export const isDeletedComment = (comment: Comment) => comment.deletedByAuthor || Boolean(comment.deletedByAdmin || comment.moderation)

export function createComment(articleId: string, contenu: string, parentId: string | null) {
  return protectedRequest<Comment>(`/articles/${articleId}/comments`, 'POST', { contenu, parentId })
}
export function editComment(id: string, contenu: string, admin = false) {
  return protectedRequest(`${admin ? '/admin' : ''}/comments/${id}`, 'PATCH', { contenu })
}
export function deleteComment(id: string) {
  return protectedRequest(`/comments/${id}`, 'DELETE')
}
export const moderationReasons = {
  'Spam': 'SPAM',
  'Insulte / comportement inapproprié': 'INAPPROPRIATE',
  'Contenu hors sujet': 'OFF_TOPIC',
  'Contenu illégal': 'ILLEGAL',
  'Autre': 'OTHER',
} as const
export function moderateComment(id: string, reason: keyof typeof moderationReasons, precision?: string) {
  return protectedRequest(`/admin/comments/${id}/moderation`, 'POST', { motif: moderationReasons[reason], precision })
}

const emptyNotifications: UserNotification[] = []
let notices = { owner: '', data: emptyNotifications, error: '' }
const subscribers = new Set<() => void>()
let notificationRequest = 0

function subscribe(listener: () => void) {
  subscribers.add(listener)
  return () => { subscribers.delete(listener) }
}
function publishNotifications(next: typeof notices) {
  notices = next
  subscribers.forEach(listener => listener())
}
export async function loadNotifications(owner?: string) {
  const revision = ++notificationRequest
  if (!owner) { publishNotifications({ owner: '', data: emptyNotifications, error: '' }); return }
  try {
    const data = await protectedRequest<UserNotification[]>('/me/notifications')
    if (revision === notificationRequest) publishNotifications({ owner, data: data.filter(item => item.userId === owner), error: '' })
  } catch (error) {
    if (revision === notificationRequest) publishNotifications({
      owner, data: notices.owner === owner ? notices.data : emptyNotifications, error: authErrorMessage(error),
    })
  }
}
export function useNotifications() {
  const user = useCurrentUser()
  const state = useSyncExternalStore(subscribe, () => notices)
  return state.owner === user?.id ? state : { data: emptyNotifications, error: '' }
}
export async function changeNotifications(owner: string, action: 'read' | 'delete', id?: string) {
  const path = `/me/notifications${id ? `/${id}` : ''}${action === 'read' ? '/read' : ''}`
  await protectedRequest(path, action === 'read' ? 'PATCH' : 'DELETE')
  await loadNotifications(owner)
}

export function blockPayload(blocks: Block[]) {
  return blocks.map(({ type, text, url, mediaId, alt, decorative, items }) => ({ type, text, url, mediaId, alt: decorative ? '' : alt, decorative, items }))
}
export function saveAssociation(blocks: Block[], coordonnees: AssociationPage['coordonnees']) {
  return protectedRequest<AssociationPage>('/admin/association', 'PATCH', { blocks: blockPayload(blocks), coordonnees })
}
export function sendContact(data: Pick<ContactMessage, 'prenom' | 'nom' | 'email' | 'sujet' | 'message'> & { site_web: string; consentement: boolean }) {
  return request('/contact', 'POST', data)
}
