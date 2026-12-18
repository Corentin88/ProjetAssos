import type { ArticleSignature, PublicNameFormat } from '../types'
import { siteName } from './siteIdentity'

export function publicNameOptions(firstName: string, lastName: string): Record<PublicNameFormat, string> {
  const initial = Array.from(lastName.trim())[0]
  return {
    FULL: [firstName, lastName].filter(Boolean).join(' '),
    INITIAL: initial ? `${firstName} ${initial}.` : firstName,
    ADMIN: 'Admin',
  }
}

/** Signatures proposées dans l'éditeur d'article : formats du nom du rédacteur et nom de l'association. */
export function articleSignatureOptions(firstName: string, lastName: string): Record<ArticleSignature, string> {
  return { ...publicNameOptions(firstName, lastName), ASSOCIATION: siteName }
}
