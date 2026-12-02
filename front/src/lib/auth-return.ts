import { matchPath } from 'react-router-dom'
import type { User } from '../types'

export type RetourConnexion = { from: string; accountId?: string }
const RETOUR_GOOGLE = 'projetassos_retour_google'

export function destinationConnexion(retour: RetourConnexion | null, user: User) {
  if (!retour || typeof retour.from !== 'string') return '/'
  const { from } = retour
  if (!/^\/(?!\/)/.test(from) || /[\\\u0000-\u0020\u007f]/.test(from)) return '/'
  if (user.statut !== 'actif' || (retour.accountId !== undefined && retour.accountId !== user.id)) return '/'

  try {
    const url = new URL(from, window.location.origin)
    if (url.origin !== window.location.origin) return '/'
    const pathname = decodeURI(url.pathname)
    if (matchPath('/admin/*', pathname)) {
      if (user.role !== 'administrateur') return '/'
    } else if (!matchPath('/mon-compte/*', pathname) && !matchPath('/profil/:id', pathname)
      && !matchPath('/profil/:id/commentaires', pathname)) {
      return '/'
    }
    return url.pathname + url.search + url.hash
  } catch {
    return '/'
  }
}

export function memoriserRetourGoogle(retour: RetourConnexion | null) {
  try {
    if (retour) sessionStorage.setItem(RETOUR_GOOGLE, JSON.stringify(retour))
    else sessionStorage.removeItem(RETOUR_GOOGLE)
  } catch {
    // Sans stockage, la connexion Google revient à l’accueil.
  }
}

export function consommerRetourGoogle(): RetourConnexion | null {
  try {
    const retour = sessionStorage.getItem(RETOUR_GOOGLE)
    sessionStorage.removeItem(RETOUR_GOOGLE)
    return retour ? JSON.parse(retour) : null
  } catch {
    return null
  }
}
