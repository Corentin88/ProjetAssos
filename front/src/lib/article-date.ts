const parisCivil = new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' })
const parisLabel = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'long', year: 'numeric' })

export function articleDate(article: { publishedAt: string | null; createdAt: string }) {
  return article.publishedAt ?? article.createdAt
}

export function parisDay(value: string | Date) {
  return parisCivil.format(new Date(value))
}

export function formatArticleDate(value: string) {
  return parisLabel.format(new Date(value))
}

export function validCivilDay(value: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return ''
  const date = new Date(value + 'T12:00:00Z')
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : ''
}
