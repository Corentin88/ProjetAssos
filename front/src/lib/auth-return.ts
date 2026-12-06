import type { User } from '../types'

export type RetourConnexion = { from: string; accountId?: string }
const RETOUR_GOOGLE = 'projetassos_retour_google'
const googleLifetime = 10 * 60_000
const articleRoute = /^\/actualites\/[\w-]+$/
const adminRoute = /^\/admin(?:\/(?:articles(?:\/[\w-]+(?:\/preview)?)?|utilisateurs(?:\/[\w-]+)?|categories|commentaires|medias|messages|association|accueil|statistiques|journal))?$/
const accountRoute = /^\/(?:mon-compte(?:\/(?:securite|mes-commentaires|notifications|supprimer))?|profil\/[\w-]+(?:\/commentaires)?)$/

export function retourDepuis(location: { pathname: string; search: string; hash: string }, anchor?: string): RetourConnexion {
  return { from: location.pathname + location.search + (anchor ? '#' + anchor : location.hash) }
}

export function destinationConnexion(retour: RetourConnexion | null, user: Pick<User, 'id' | 'statut' | 'role'>) {
  const from = retour?.from
  if (typeof from !== 'string' || from.length > 4096 || !/^\/(?!\/)/.test(from) || /[\\\s\p{Cc}]/u.test(from)) return '/'
  if (user.statut !== 'actif' || (retour?.accountId !== undefined && retour.accountId !== user.id)) return '/'
  const [pathname] = from.split(/[?#]/, 1)
  if (!articleRoute.test(pathname) && !accountRoute.test(pathname) &&
    !(user.role === 'administrateur' && adminRoute.test(pathname))) return '/'
  try {
    const url = new URL(from, 'https://projetassos.invalid')
    if (/[\\\p{Cc}]/u.test(decodeURIComponent(url.search)) || (url.hash && !/^#[\w-]+$/.test(url.hash))) return '/'
    return url.pathname + url.search + url.hash
  } catch {
    return '/'
  }
}

export function memoriserRetourGoogle(retour: RetourConnexion | null) {
  try {
    if (retour) sessionStorage.setItem(RETOUR_GOOGLE, JSON.stringify({ retour, expiresAt: Date.now() + googleLifetime }))
    else sessionStorage.removeItem(RETOUR_GOOGLE)
  } catch {
    // Sans stockage, la connexion Google revient à l’accueil.
  }
}

export function consommerRetourGoogle(): RetourConnexion | null {
  try {
    const raw = sessionStorage.getItem(RETOUR_GOOGLE)
    sessionStorage.removeItem(RETOUR_GOOGLE)
    const saved = raw ? JSON.parse(raw) as { retour: RetourConnexion; expiresAt: number } : null
    return saved && Number.isFinite(saved.expiresAt) && saved.expiresAt > Date.now() ? saved.retour : null
  } catch {
    return null
  }
}
