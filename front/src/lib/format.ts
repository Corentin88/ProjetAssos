const dtfLong = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})
const dtfLongTime = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})
const dtfMoisAnnee = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' })

export function formatDate(iso: string | null): string {
  if (!iso) return '—'
  return dtfLong.format(new Date(iso))
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return '—'
  return dtfLongTime.format(new Date(iso))
}

/** « Membre depuis novembre 2025 » */
export function formatMoisAnnee(iso: string): string {
  return dtfMoisAnnee.format(new Date(iso))
}

export function formatTaille(ko: number): string {
  if (ko >= 1000) return `${(ko / 1000).toFixed(1)} Mo`
  return `${ko} Ko`
}

export function formatNombre(n: number): string {
  return new Intl.NumberFormat('fr-FR').format(n)
}

/** Date-heure locale pour un <input type="datetime-local"> */
export function toInputDateTime(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** Nom complet d’un compte ; « Utilisateur supprimé » lorsqu’il n’existe plus. */
export function fullName(user: { prenom: string; nom: string } | null | undefined): string {
  if (!user) return 'Utilisateur supprimé'
  return `${user.prenom} ${user.nom}`.trim()
}
