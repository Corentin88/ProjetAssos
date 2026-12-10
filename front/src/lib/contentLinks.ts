export function lireAdresse(url: string): URL | null {
  try {
    return new URL(url)
  } catch {
    return null
  }
}

function contientCaractereInterdit(url: string) {
  return url.includes('\\') || Array.from(url).some(caractere => caractere < ' ' || caractere === '\u007f')
}

export function estLienInterne(url: string) {
  return /^\/(?!\/)/.test(url) && !contientCaractereInterdit(url)
}

export function estLienAutorise(url: string) {
  if (contientCaractereInterdit(url)) return false
  if (estLienInterne(url)) return true
  const adresse = lireAdresse(url)
  return Boolean(adresse && !adresse.username && !adresse.password
    && ['http:', 'https:', 'mailto:', 'tel:'].includes(adresse.protocol))
}

/** Extrait l'identifiant YouTube d'une URL (§19 : vérification de l'URL) */
export function youtubeId(url: string | undefined): string | null {
  const adresse = lireAdresse(url?.trim() ?? '')
  if (!adresse || adresse.username || adresse.password || !['http:', 'https:'].includes(adresse.protocol)) return null
  const domaine = adresse.host
  let id: string | null | undefined
  if (domaine === 'youtu.be') id = adresse.pathname.slice(1)
  else if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'www.youtube-nocookie.com'].includes(domaine)) {
    id = adresse.pathname === '/watch'
      ? adresse.searchParams.get('v')
      : adresse.pathname.match(/^\/(?:embed|shorts)\/([^/]+)$/)?.[1]
  }
  return id && /^[\w-]{11}$/.test(id) ? id : null
}
