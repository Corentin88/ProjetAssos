import { siteName } from './siteIdentity'

export const defaultBanner = {
  title: siteName,
  description: 'Ateliers, culture et solidarité font vivre le village. Retrouvez les événements et les nouvelles de l’association.',
  buttonLabel: 'Voir les actualités',
  buttonHref: '/actualites',
  photoSeconds: 6,
}

export const maxBannerImages = 12
export const defaultFeaturedSeconds = 8
export const bannerPages = {
  '/actualites': 'Page Actualités',
  '/association': 'Page L’association',
  '/contact': 'Page Contact',
} as const

export function isBannerPage(value: string): value is keyof typeof bannerPages {
  return Object.prototype.hasOwnProperty.call(bannerPages, value)
}

export function validBannerHref(value: string, externalOnly: boolean) {
  const href = value.trim()
  if (/[\\\s\p{Cc}]/u.test(href)) return false
  const internal = !externalOnly && /^\/(?!\/)/.test(href)
  const base = 'https://projetassos.invalid'
  try {
    const url = internal ? new URL(href, base) : new URL(href)
    return url.protocol === 'https:' && !url.username && !url.password
      && (internal ? url.origin === base && !url.pathname.startsWith('//') : /^https:\/\/[^/]/i.test(href))
  } catch {
    return false
  }
}

export type BannerImage = { id: string; file: string; nom: string; animated?: boolean; largeur?: number; hauteur?: number }
export type HomeBanner = typeof defaultBanner & { images: BannerImage[] }
export type AdminHomeBanner = HomeBanner & { buttonArticleId: string | null; defaultArticleCover: BannerImage | null }
export type HomeBannerResponse<T = HomeBanner> = { banner: T | null }
