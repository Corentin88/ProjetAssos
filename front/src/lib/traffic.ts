import { useEffect, useRef, useSyncExternalStore } from 'react'
import { usePageVisible } from '../hooks/usePageVisible'
import { apiUrl } from './auth'

type PrivacyChoice = 'accepted' | 'declined' | 'unset'
type PublicPage = 'HOME' | 'NEWS' | 'ASSOCIATION' | 'CONTACT' | 'ARTICLE'

const preferenceKey = 'projetassos-audience-preference'
const lastViewKey = 'projetassos-audience-last-view'
const preferenceLifetime = 180 * 24 * 60 * 60 * 1000
const visitTimeout = 30 * 60 * 1000
const preferenceEvent = 'projetassos-audience-change'
let temporaryChoice: { value: PrivacyChoice; expires: number } | undefined
let lastView = 0

function getPreference(): PrivacyChoice {
  if (temporaryChoice && temporaryChoice.expires > Date.now()) return temporaryChoice.value
  try {
    const value = localStorage.getItem(preferenceKey)
    const [choice, expires] = value?.split(':') ?? []
    return (choice === 'accepted' || choice === 'declined') && Number(expires) > Date.now() ? choice : 'unset'
  } catch {
    return 'unset'
  }
}

function clearLastView() {
  lastView = 0
  try { sessionStorage.removeItem(lastViewKey) } catch { /* Mode sans stockage. */ }
}

function subscribe(listener: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key !== preferenceKey && event.key !== null) return
    temporaryChoice = undefined
    if (getPreference() !== 'accepted') clearLastView()
    listener()
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener(preferenceEvent, listener)
  return () => {
    window.removeEventListener('storage', onStorage)
    window.removeEventListener(preferenceEvent, listener)
  }
}

export function useTrafficPreference() {
  return useSyncExternalStore(subscribe, getPreference)
}

export function setTrafficPreference(choice: Exclude<PrivacyChoice, 'unset'>) {
  const expires = Date.now() + preferenceLifetime
  try {
    localStorage.setItem(preferenceKey, `${choice}:${expires}`)
    temporaryChoice = undefined
  } catch {
    temporaryChoice = { value: choice, expires }
  }
  if (choice === 'declined') clearLastView()
  window.dispatchEvent(new Event(preferenceEvent))
}

// Une visite commence à la première vue comptée dans l'onglet ou après 30 minutes sans vue.
// sessionStorage est propre à chaque onglet ; la copie en mémoire couvre un navigateur sans stockage.
// Une heure future (horloge reculée) ouvre aussi une nouvelle visite plutôt que d'en prolonger une fausse.
// Rien n'est appelé sans consentement explicite : usePublicPageView vérifie la préférence avant tout envoi.
function startVisit(now: number) {
  let previous = lastView
  try {
    previous = Math.max(previous, Number(sessionStorage.getItem(lastViewKey)) || 0)
    sessionStorage.setItem(lastViewKey, String(now))
  } catch { /* La fenêtre de visite reste disponible en mémoire. */ }
  lastView = now
  return previous <= now - visitTimeout || previous > now
}

export function usePublicPageView(page: PublicPage, articleId?: string) {
  const consent = useTrafficPreference() === 'accepted'
  const visible = usePageVisible()
  const recorded = useRef<string>()
  useEffect(() => {
    if (!consent || getPreference() !== 'accepted' || (page === 'ARTICLE' && !articleId)) {
      recorded.current = undefined
      return
    }
    const key = articleId ?? page
    if (!visible || recorded.current === key) return
    // Les changements de filtres, d’ancres et les doubles effets React ne sont pas de nouvelles vues.
    recorded.current = key
    void fetch(apiUrl('/traffic/page-view'), {
      method: 'POST',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page, articleId, newVisit: startVisit(Date.now()), consent: true }),
      keepalive: true,
    }).catch(() => { /* Une vue perdue ne doit pas interrompre la navigation. */ })
  }, [consent, visible, page, articleId])
}
