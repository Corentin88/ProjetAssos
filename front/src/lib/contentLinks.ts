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
