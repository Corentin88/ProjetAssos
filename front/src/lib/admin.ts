import type { ApiAvatar, Comment, ContactMessage, ContactReply, Role, User } from '../types'
import type { PageInfo } from './pagination'
import { ApiError, mapAvatar, authErrorMessage, protectedRequest } from './auth'
import { useResource } from './community'

export const actionLabels = {
  CREATE: 'Création', UPDATE: 'Modification', DELETE: 'Suppression', SUSPEND: 'Suspension',
  REACTIVATE: 'Réactivation', CHANGE_ROLE: 'Changement de rôle', PUBLISH: 'Publication',
  SCHEDULE: 'Programmation', CANCEL_SCHEDULE: 'Annulation de programmation', TRASH: 'Mise à la corbeille',
  RESTORE: 'Restauration', UNPUBLISH: 'Retrait de publication',
} as const

export const targetLabels = {
  HOME_BANNER: 'Bannière de la page d’accueil',
  ACCOUNT: 'Compte', ARTICLE: 'Article', CATEGORY: 'Catégorie', TAG: 'Tag', COMMENT: 'Commentaire',
  MEDIA: 'Média', ASSOCIATION: 'Page Association', CONTACT_MESSAGE: 'Message de contact', ACTIVITY_LOG: 'Entrée du journal',
  DECORATION: 'Décoration', PAGE_TEXTS: 'Textes d’une page publique', NEWSLETTER: 'Newsletter',
} as const

export interface JournalEntry {
  id: string
  action: keyof typeof actionLabels
  target: keyof typeof targetLabels
  actorId: string | null
  actorLabel: string | null
  targetId: string | null
  targetLabel: string | null
  description: string
  at: string
}

export interface JournalResult extends PageInfo {
  entries: JournalEntry[]
  actors: { id: string; label: string }[]
  /** Nombre total d'entrées du journal, sans filtre. */
  totals: { tous: number }
}

export interface AccountPage extends PageInfo {
  accounts: AdminAccount[]
  totals: { tous: number }
}

export interface ContactPage extends PageInfo {
  messages: ContactMessage[]
  totals: { tous: number; nonLus: number }
}

/** Commentaire de la modération : la page joint son fil (parent et réponses), absent de la liste paginée. */
export interface AdminComment extends Comment {
  reponses: Comment[]
  parent: Comment | null
}

export interface CommentPage extends PageInfo {
  comments: AdminComment[]
  totals: { tous: number; visibles: number; auteur: number; moderation: number }
  articles: { id: string; titre: string }[]
}

interface AdminOverview {
  accounts: { ADMIN: number; USER: number }
  articles: { DRAFT: number; PUBLISHED: number; SCHEDULED: number; TRASHED: number }
  suspended: number
  comments: number
  unreadMessages: number
  media: number
  scheduled: { id: string; scheduledAt: string; title: string }[]
  recent: JournalEntry[]
}

export function useAdminOverview() {
  return useResource<AdminOverview>('/admin/overview', true)
}

export function journalTarget(entry: JournalEntry) {
  return entry.targetLabel || [targetLabels[entry.target], entry.targetId].filter(Boolean).join(' · ')
}

export function journalActor(entry: JournalEntry) {
  return entry.actorLabel ?? 'Action automatique ou compte supprimé'
}

export interface AdminAccount {
  id: string
  email: string
  firstName: string
  lastName: string
  role: 'USER' | 'ADMIN'
  status: 'ACTIVE' | 'SUSPENDED'
  createdAt: string
  lastActiveAt: string | null
  invitationPending: boolean
  authMethods: ('password' | 'google')[]
  avatar: ApiAvatar
  pendingEmail?: string | null
  publicCommentCount?: number
  isLastAdmin?: boolean
}

export function accountDisplay(account: AdminAccount): Pick<User, 'id' | 'prenom' | 'nom' | 'email' | 'role' | 'statut' | 'avatar' | 'authMethods' | 'createdAt'> & {
  lastActivityAt: string | null; invitationPending: boolean; pendingEmail?: string | null; publicCommentCount?: number; isLastAdmin?: boolean
} {
  return {
    id: account.id, prenom: account.firstName, nom: account.lastName, email: account.email,
    role: account.role === 'ADMIN' ? 'administrateur' : 'utilisateur',
    statut: account.status === 'ACTIVE' ? 'actif' : 'suspendu',
    avatar: mapAvatar(account.avatar), createdAt: account.createdAt, lastActivityAt: account.lastActiveAt,
    authMethods: account.authMethods.map(method => method === 'google' ? 'google' : 'motdepasse'),
    invitationPending: account.invitationPending, pendingEmail: account.pendingEmail,
    publicCommentCount: account.publicCommentCount, isLastAdmin: account.isLastAdmin,
  }
}

export function adminError(error: unknown) {
  return error instanceof ApiError && error.status === 503
    ? 'Courriel indisponible. Vérifiez la configuration SMTP.'
    : authErrorMessage(error)
}

// ------------------------------------------------------------
// Appels d’administration des comptes et des messages de contact.
// Ils passent tous par protectedRequest : une écriture refusée en 401 n’est jamais rejouée automatiquement.
// ------------------------------------------------------------
type ApiRole = 'USER' | 'ADMIN'
export const apiRole = (role: Role): ApiRole => role === 'administrateur' ? 'ADMIN' : 'USER'

export function inviteAccount(invitation: { firstName: string; lastName: string; email: string; role: ApiRole }) {
  return protectedRequest('/users/invitations', 'POST', invitation)
}

/** Le changement d’adresse n’est effectif qu’après confirmation par courriel ; la réponse indique si l’envoi a eu lieu. */
export function updateAccount(id: string, changes: { firstName: string; lastName: string; email?: string }) {
  return protectedRequest<{ emailConfirmationRequested: boolean; emailConfirmationSent: boolean }>(`/users/${id}`, 'PATCH', changes)
}

/** `currentRole` permet au serveur de refuser un changement décidé sur un écran devenu obsolète (409). */
export function changeAccountRole(id: string, currentRole: ApiRole, role: ApiRole) {
  return protectedRequest(`/users/${id}/role`, 'PATCH', { currentRole, role, confirmed: true })
}

export function changeAccountStatus(id: string, status: 'ACTIVE' | 'SUSPENDED') {
  return protectedRequest(`/users/${id}/status`, 'PATCH', { status })
}

export function deleteAccount(id: string) {
  return protectedRequest(`/users/${id}`, 'DELETE', { confirmed: true })
}

/**
 * Renvoi d'invitation : nouveau lien à usage unique, les précédents sont révoqués par l'API.
 * 429 : délai entre deux envois (message et Retry-After fournis par l'API).
 * 503 : relais SMTP indisponible ou envoi non confirmé ; l'API a alors révoqué le lien non remis.
 */
export function resendInvitation(id: string) {
  return protectedRequest<{ validityMinutes: number }>(`/users/${id}/invitation/resend`, 'POST')
}

export function invitationError(error: unknown) {
  return error instanceof ApiError && error.status === 503
    ? 'Le relais de courriel n’a pas confirmé l’envoi. Aucun lien valide n’a été conservé : vous pouvez renvoyer l’invitation.'
    : adminError(error)
}

export function resetAccountAvatar(id: string) {
  return protectedRequest(`/users/${id}/avatar`, 'DELETE', { confirmed: true })
}

export function markContactMessage(id: string, lu: boolean) {
  return protectedRequest(`/admin/contact/${id}/read`, 'PATCH', { lu })
}

export function markAllContactMessagesRead() {
  return protectedRequest('/admin/contact/read', 'PATCH')
}

/**
 * Le même `operationId` doit être renvoyé tant que la réponse n’est pas résolue : le serveur retrouve
 * alors l’intention existante au lieu d’envoyer un second courriel. Délai porté à 40 s pour couvrir SMTP.
 */
export function replyToContact(id: string, attempt: { operationId: string; message: string }) {
  return protectedRequest<ContactReply>(`/admin/contact/${id}/reply`, 'POST', attempt, false, 40_000)
}

/** Confirmation manuelle d’un envoi incertain, après vérification dans la boîte d’envoi SMTP. */
export function resolveContactReply(id: string, replyId: string, status: 'SENT' | 'FAILED') {
  return protectedRequest<ContactReply>(`/admin/contact/${id}/replies/${replyId}`, 'PATCH', { status })
}

export function deleteContactMessage(id: string) {
  return protectedRequest(`/admin/contact/${id}`, 'DELETE')
}
