import { useSyncExternalStore } from 'react'
import { apiUrl } from '../lib/auth'
import { parsePreview } from './themes.ts'
import type { ActiveDecoration } from './themes.ts'

/**
 * Décoration active partagée par toutes les pages publiques.
 *
 * Une requête anonyme (sans cookie ni jeton) : elle ne compte pas comme une activité et ne
 * prolonge aucune session. Rafraîchissement :
 * - au début ou à la fin d'une programmation, grâce à nextChangeAt fourni par le serveur ;
 * - au plus tard toutes les 5 minutes pendant que l'onglet est visible, pour suivre une
 *   activation ou une désactivation décidée par un administrateur ;
 * - au retour sur l'onglet, si la dernière lecture date de plus d'une minute.
 */
const maxDelayMs = 5 * 60_000
const minDelayMs = 2_000
const refocusMs = 60_000
const previewKey = 'projetassos_apercu_decoration'

type State = { decoration: ActiveDecoration | null; preview: ActiveDecoration | null }
let state: State = { decoration: null, preview: readPreview() }
const listeners = new Set<() => void>()
let users = 0
let timer: number | undefined
let loadedAt = 0
let nextChange: string | null = null
let revision = 0

function emit(next: Partial<State>) {
  state = { ...state, ...next }
  for (const listener of listeners) listener()
}

function readPreview() {
  try {
    return parsePreview(JSON.parse(sessionStorage.getItem(previewKey) ?? 'null'))
  } catch {
    return null
  }
}

function schedule() {
  window.clearTimeout(timer)
  if (!users || document.visibilityState !== 'visible') return
  const untilChange = nextChange ? Date.parse(nextChange) - Date.now() : Infinity
  const delay = Math.min(maxDelayMs, Math.max(minDelayMs, untilChange))
  timer = window.setTimeout(() => void refreshDecoration(), delay)
}

/** Relit la décoration active ; à appeler aussi après une action d'administration. */
export async function refreshDecoration() {
  window.clearTimeout(timer)
  const current = ++revision
  loadedAt = Date.now()
  try {
    const response = await fetch(apiUrl('/decorations/active'), {
      credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) throw new Error()
    const body = await response.json() as { decoration: ActiveDecoration | null; nextChangeAt: string | null }
    if (current === revision) {
      nextChange = body.nextChangeAt
      emit({ decoration: body.decoration })
    }
  } catch {
    // En cas d'échec, l'affichage précédent est conservé jusqu'à la prochaine tentative.
  }
  if (current === revision) schedule()
}

function onVisible() {
  if (document.visibilityState !== 'visible') return window.clearTimeout(timer)
  if (Date.now() - loadedAt >= refocusMs) void refreshDecoration()
  else schedule()
}

/** Démarre la synchronisation tant qu'au moins une mise en page publique est montée (compatible StrictMode). */
export function startDecorationSync() {
  if (users++ === 0) {
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    // Le montage d'essai de StrictMode annule ce départ avant toute requête.
    timer = window.setTimeout(() => void refreshDecoration(), 0)
  }
  return () => {
    if (--users > 0) return
    document.removeEventListener('visibilitychange', onVisible)
    window.removeEventListener('focus', onVisible)
    window.clearTimeout(timer)
    revision++
  }
}

/** Aperçu propre à cet onglet : rien n'est enregistré côté serveur ni dans les préférences. */
export function setDecorationPreview(preview: ActiveDecoration | null) {
  try {
    if (preview) sessionStorage.setItem(previewKey, JSON.stringify(preview))
    else sessionStorage.removeItem(previewKey)
  } catch {
    // L'aperçu reste actif en mémoire si le stockage de session est indisponible.
  }
  emit({ preview })
}

/** Paramètre d'URL d'un aperçu ouvert depuis l'administration dans un nouvel onglet. */
export const previewParam = 'apercu-decoration'

export function previewUrl(preview: ActiveDecoration) {
  const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(preview))))
  return `${window.location.pathname}${window.location.search}#/?${previewParam}=${encodeURIComponent(encoded)}`
}

export function decodePreview(value: string) {
  try {
    return parsePreview(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(value), char => char.charCodeAt(0)))))
  } catch {
    return null
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useDecorationState() {
  return useSyncExternalStore(subscribe, () => state)
}
