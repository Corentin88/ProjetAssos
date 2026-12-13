import { useCallback, useEffect, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { useResource } from '../lib/community'
import { nextListParams, readPage, readPageSize } from '../lib/pagination'
import type { PageInfo } from '../lib/pagination'

/**
 * État d'une liste d'administration porté par l'adresse (page, taille, filtres, recherche) :
 * il survit à l'ouverture d'une fiche, au retour arrière et à l'actualisation.
 */
export function useListParams() {
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const setParam = useCallback((key: string, value: string) => {
    setParams(current => nextListParams(current, key, value), { replace: true })
  }, [setParams])
  return {
    params,
    setParam,
    page: readPage(params.get('page')),
    limit: readPageSize(params.get('taille')),
    /** À transmettre aux liens vers une fiche pour revenir exactement à cette vue. */
    origin: { from: `${location.pathname}${location.search}` },
  }
}

/** Recherche appliquée après une courte pause de saisie, pour ne pas solliciter l'API à chaque touche. */
export function useDebouncedSearch(value: string, delay = 250) {
  const trimmed = value.trim()
  const [applied, setApplied] = useState(trimmed)
  useEffect(() => {
    const timer = window.setTimeout(() => setApplied(trimmed), delay)
    return () => window.clearTimeout(timer)
  }, [trimmed, delay])
  return { applied, pending: applied !== trimmed }
}

/**
 * Charge une page de l'API. `shown` garde la dernière réponse pendant un rechargement
 * pour que la pagination et les compteurs ne disparaissent pas à chaque changement.
 */
export function usePagedResource<T extends PageInfo>(
  path: string | undefined, page: number, setParam: (key: string, value: string) => void,
  /** Version du magasin de contenu : la liste est rechargée quand elle change (voir useDbVersion). */
  version = 0,
) {
  const resource = useResource<T>(path, true, { version })
  const [previous, setPrevious] = useState<T>()
  useEffect(() => { if (resource.data) setPrevious(resource.data) }, [resource.data])
  // L'API ramène une page devenue hors limites (suppression du dernier élément, filtre) à la
  // dernière page valide : l'adresse suit la page réellement servie.
  useEffect(() => {
    if (resource.data && resource.data.page !== page) setParam('page', String(resource.data.page))
  }, [resource.data, page, setParam])
  return { ...resource, shown: resource.data ?? previous }
}
