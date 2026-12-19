import { useEffect, useState } from 'react'
import { protectedRequest, request } from './auth'
import type { PageInfo } from './pagination'

/**
 * Textes validés de la newsletter, partagés par les formulaires du site. Ils ne promettent pas un
 * e-mail par article : selon le réglage de l'administration, l'envoi est immédiat ou hebdomadaire.
 */
export const NEWSLETTER_INVITATION =
  'Recevez les nouvelles publications du CAPSC d’Arches directement par e-mail. Désabonnement à tout moment.'
/** Version courte du pied de page, où la colonne est étroite. */
export const NEWSLETTER_INVITATION_COURTE = 'Recevez les nouvelles publications par e-mail.'
export const NEWSLETTER_DESABONNEMENT = 'Désabonnement à tout moment.'
export const NEWSLETTER_CASE = 'Je souhaite recevoir la newsletter du CAPSC d’Arches.'
export const NEWSLETTER_CASE_AIDE =
  'Recevez les nouvelles publications du CAPSC d’Arches directement par e-mail. Vous pourrez vous désabonner à tout moment depuis votre compte ou depuis les e-mails reçus.'

/** Réponse identique que l'adresse soit nouvelle ou déjà abonnée (aucune énumération possible). */
export const NEWSLETTER_DEMANDE_ENREGISTREE =
  'Si votre adresse n’est pas déjà abonnée, vous allez recevoir un e-mail pour confirmer votre abonnement.'

export type AccountNewsletterStatus = 'NONE' | 'PENDING' | 'ACTIVE' | 'UNSUBSCRIBED'
export type AccountNewsletter = { status: AccountNewsletterStatus; email: string; available: boolean }

/** Message affiché à la place des propositions d'abonnement tant que la newsletter n'est pas ouverte. */
export const NEWSLETTER_FERMEE = 'Les inscriptions à la newsletter ne sont pas encore ouvertes.'

let disponibilite: Promise<boolean> | undefined

/**
 * Inscriptions ouvertes ou non (newsletter volontairement activée et configurée). Lue une fois par
 * chargement du site ; en cas d'erreur réseau, les formulaires restent masqués et la lecture sera
 * retentée au prochain affichage.
 */
export function newsletterAvailability() {
  disponibilite ??= Promise.resolve().then(() => request<{ available?: boolean } | undefined>('/newsletter/availability')).then(
    reponse => reponse?.available === true,
    () => {
      disponibilite = undefined
      return false
    },
  )
  return disponibilite
}

/** `undefined` pendant la lecture : rien n'est affiché, pour éviter l'apparition puis la disparition d'un formulaire. */
export function useNewsletterAvailable() {
  const [disponible, setDisponible] = useState<boolean>()
  useEffect(() => {
    let actif = true
    void newsletterAvailability().then(valeur => {
      if (actif) setDisponible(valeur)
    })
    return () => {
      actif = false
    }
  }, [])
  return disponible
}

/** 202 Accepted : l'e-mail de confirmation part de façon asynchrone. */
export function subscribeNewsletter(email: string) {
  return request<void>('/newsletter/subscriptions', 'POST', { email })
}

export function confirmNewsletter(token: string) {
  return request<{ confirmed: boolean }>('/newsletter/confirm', 'POST', { token })
}

export function subscribeAccountNewsletter() {
  return protectedRequest<AccountNewsletter>('/newsletter/me', 'POST')
}

export function unsubscribeAccountNewsletter() {
  return protectedRequest<AccountNewsletter>('/newsletter/me', 'DELETE')
}

// ─── Administration ─────────────────────────────────────────────────────────

export type SubscriptionStatus = 'PENDING' | 'ACTIVE' | 'UNSUBSCRIBED'
export type NewsletterSubscriber = {
  id: string
  email: string
  status: SubscriptionStatus
  hasAccount: boolean
  confirmationPending: boolean
  requestedAt: string
  confirmedAt: string | null
  unsubscribedAt: string | null
  createdAt: string
  syncStatus: 'PENDING' | 'SYNCED' | 'FAILED'
  syncError: string | null
}
export type CampaignStatus = 'PENDING' | 'SENDING' | 'SENT' | 'FAILED' | 'UNCERTAIN' | 'SKIPPED'
export type NewsletterCampaign = {
  id: string
  /** ARTICLE : annonce d'un article ; DIGEST : récapitulatif hebdomadaire de plusieurs articles. */
  kind: 'ARTICLE' | 'DIGEST'
  articleCount: number
  periodStart: string | null
  periodEnd: string | null
  articleId: string | null
  articleTitle: string
  status: CampaignStatus
  attempts: number
  lastError: string | null
  createdAt: string
  sentAt: string | null
  broadcastCreated: boolean
  retryable: boolean
}
export type NewsletterStats = { active: number; pending: number; unsubscribed: number; syncFailed: number; unsubscribeSyncFailed: number }
export type NewsletterConfiguration = {
  state: 'DISABLED' | 'SIMULATED' | 'INCOMPLETE' | 'READY'
  simulation: boolean
  issues: string[]
  apiKeyConfigured: boolean
  segmentConfigured: boolean
  topicConfigured: boolean
  webhookConfigured: boolean
  dedicatedAccount: boolean
  sender: string | null
  campaignMaxAgeHours: number
}
export type SubscribersPage = PageInfo & { subscriptions: NewsletterSubscriber[]; totals: { tous: number; actifs: number } }
export type CampaignsPage = PageInfo & { campaigns: NewsletterCampaign[]; totals: { tous: number } }

/** Libellés métier : « envoyée » signifie acceptée par Resend, jamais « reçue ». */
export const CAMPAIGN_LABELS: Record<CampaignStatus, string> = {
  PENDING: 'En attente',
  SENDING: 'En cours',
  SENT: 'Envoyée (acceptée par Resend)',
  FAILED: 'Échouée',
  UNCERTAIN: 'À vérifier',
  SKIPPED: 'Non envoyée',
}
export const SUBSCRIPTION_LABELS: Record<SubscriptionStatus, string> = {
  PENDING: 'Confirmation en attente',
  ACTIVE: 'Abonné',
  UNSUBSCRIBED: 'Désabonné',
}

/** INDIVIDUAL : un e-mail à chaque première publication ; WEEKLY : un récapitulatif par semaine. */
export type NewsletterSendMode = 'INDIVIDUAL' | 'WEEKLY'
export type NewsletterSettingsInput = { mode: NewsletterSendMode; weekday: number; time: string }
export type NewsletterSettings = NewsletterSettingsInput & {
  timeZone: string
  /** Prochain récapitulatif (null en envoi immédiat). */
  nextDigestAt: string | null
  lastDigestAt: string
  /** Articles publiés dont l'annonce n'est pas encore partie. */
  pendingArticles: number
}
/** Jours ISO 8601 : 1 = lundi … 7 = dimanche. */
export const WEEKDAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'] as const

export function saveNewsletterSettings(settings: NewsletterSettingsInput) {
  return protectedRequest<NewsletterSettings>('/admin/newsletter/settings', 'PUT', settings)
}

export function adminUnsubscribe(id: string) {
  return protectedRequest<void>(`/admin/newsletter/subscriptions/${id}/unsubscribe`, 'POST')
}

export function retryCampaign(id: string) {
  return protectedRequest<void>(`/admin/newsletter/campaigns/${id}/retry`, 'POST')
}

/** Compteur de GET /usage : `limit` null = aucun plafond sur l'offre. */
export type UsageCounter = { used: number; limit: number | null; resetsAt?: string }
/** Consommation de tout le compte Resend (partagée avec les autres projets du compte). */
export type ResendUsage = {
  contacts?: UsageCounter
  segments?: UsageCounter
  emailsDaily?: UsageCounter
  emailsMonthly?: UsageCounter
}
export type NewsletterCheck = { ok: boolean; message: string; checkedAt: string; usage: ResendUsage | null; usageMessage?: string }

export function checkNewsletterConfiguration() {
  return protectedRequest<NewsletterCheck>('/admin/newsletter/config/check', 'POST')
}

export function resyncSubscription(id: string) {
  return protectedRequest<void>(`/admin/newsletter/subscriptions/${id}/sync`, 'POST')
}
