const listLocation = /^\/(?:actualites)?(?:\?[^#]*)?(?:#[\w-]+)?$/
const articleLocation = /^\/actualites\/[\w-]+(?:\?[^#]*)?$/

function validated(value: unknown, pattern: RegExp) {
  if (typeof value !== 'string' || value.length > 4096 || /[\\\s\p{Cc}]/u.test(value) || !pattern.test(value)) return
  try {
    if (!/[\\\p{Cc}]/u.test(decodeURIComponent(value))) return value
  } catch {
    // Une destination partiellement encodée n’est pas exploitable.
  }
}

export function articleOrigin(from: unknown) {
  return validated(from, listLocation)
}

export function previousArticle(from: unknown, current: string) {
  const valid = validated(from, articleLocation)
  if (valid?.split('?')[0] !== current) return valid
}

export function canonicalArticleUrl(origin: string, pathname: string, slug: string) {
  const url = new URL(pathname, origin)
  url.hash = '/actualites/' + encodeURIComponent(slug)
  return url.href
}

export async function shareArticle(browser: Pick<Navigator, 'share' | 'canShare' | 'clipboard'>, title: string, url: string) {
  const data = { title, url }
  try {
    if (browser.share && (!browser.canShare || browser.canShare(data))) {
      await browser.share(data)
      return 'shared'
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') return 'cancelled'
  }
  try {
    if (browser.clipboard) {
      await browser.clipboard.writeText(url)
      return 'copied'
    }
  } catch {
    // En contexte non sécurisé ou sans permission, le lien reste sélectionnable.
  }
  return 'manual'
}
