/**
 * Récupération des modifications non enregistrées de l'éditeur d'article.
 *
 * Une seule copie, en mémoire uniquement (jamais dans localStorage ni sessionStorage) : le brouillon
 * peut contenir des données non publiées et ne doit pas survivre à l'onglet ni être lu par un autre compte.
 * - Tant que l'éditeur est ouvert, la copie est tenue à jour et n'expire pas.
 * - En quittant l'éditeur (navigation interne), elle est mise en pause et conservée 30 minutes :
 *   revenir sur le même article propose de la reprendre.
 * - Elle est liée au compte (`owner`) et à l'article (`articleKey`) ; un changement de compte, une perte du
 *   rôle administrateur ou une suspension l'effacent (restrictRecovery, appelé par lib/auth.ts).
 * - Une déconnexion volontaire avec une copie en cours demande d'abord confirmation (confirmEditorLogout).
 */
import { useSyncExternalStore } from 'react'
import type { Article, Media } from '../types'

export type EditorialFields = Pick<Article, 'titre' | 'blocks' | 'categorieIds' | 'tagIds' | 'coverMediaId' | 'authorNameFormat'> & {
  editorialDate: string | null
  dateProgrammation: string
}

export type EditorRecovery = {
  owner: string
  articleKey: string
  draftId: string
  revision?: string
  fields: EditorialFields
  media: Media[]
}

const recoveryLifetime = 30 * 60_000
let draft: EditorRecovery | undefined
let editorOwner: string | undefined
let timer: ReturnType<typeof setTimeout> | undefined
let expiresAt = Infinity
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function readRecovery(owner?: string, articleKey?: string) {
  if (draft && expiresAt > Date.now() && draft.owner === owner &&
    (articleKey === undefined || draft.articleKey === articleKey)) return draft
}

/** Les abonnés ne sont prévenus qu'au premier enregistrement : la saisie ne provoque pas de nouveau rendu global. */
export function storeRecovery(entry: EditorRecovery) {
  if (entry.owner !== editorOwner) return
  clearTimeout(timer)
  const wasDirty = Boolean(draft)
  expiresAt = Infinity
  draft = entry
  if (!wasDirty) emit()
}

export function pauseRecovery(owner: string, articleKey: string) {
  if (!readRecovery(owner, articleKey)) return
  clearTimeout(timer)
  expiresAt = Date.now() + recoveryLifetime
  timer = setTimeout(() => discardRecovery(owner, articleKey), recoveryLifetime)
}

export function discardRecovery(owner?: string, articleKey?: string) {
  if (!draft || (owner !== undefined && draft.owner !== owner) ||
    (articleKey !== undefined && draft.articleKey !== articleKey)) return
  clearTimeout(timer)
  draft = undefined
  emit()
}

export function restrictRecovery(owner: string, canEdit: boolean) {
  editorOwner = canEdit ? owner : undefined
  if (draft && draft.owner !== editorOwner) {
    discardRecovery()
    if (pendingLogout) answerEditorLogout(false)
  }
}

export function usePendingRecovery(owner?: string, articleKey?: string) {
  return useSyncExternalStore(subscribe, () => Boolean(readRecovery(owner, articleKey)))
}

let pendingLogout: ((confirmed: boolean) => void) | undefined

/**
 * Demande de confirmation de déconnexion, résolue par la boîte de dialogue via answerEditorLogout.
 * Une seconde demande pendant qu'une première attend est refusée, pour éviter deux dialogues concurrents.
 */
export function confirmEditorLogout() {
  if (pendingLogout) return Promise.resolve(false)
  return new Promise<boolean>(resolve => {
    pendingLogout = resolve
    emit()
  })
}

export function useEditorLogoutConfirmation() {
  return useSyncExternalStore(subscribe, () => Boolean(pendingLogout))
}

export function answerEditorLogout(confirmed: boolean) {
  const resolve = pendingLogout
  pendingLogout = undefined
  emit()
  resolve?.(confirmed)
}
