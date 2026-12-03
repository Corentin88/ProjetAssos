// null représente une saisie rejetée par le champ numérique, distincte d'un champ vide.
export type TrailDurationInput = Record<'hours' | 'minutes', string | null>

export function splitTrailDuration(seconds: number | null): TrailDurationInput {
  if (seconds === null) return { hours: '', minutes: '' }
  return { hours: String(Math.floor(seconds / 3600)), minutes: String(Math.floor(seconds / 60) % 60) }
}

export function parseTrailDuration({ hours, minutes }: TrailDurationInput) {
  const hourCount = Number(hours)
  const minuteCount = Number(minutes)
  const seconds = hourCount * 3600 + minuteCount * 60
  const errors: Partial<Record<keyof TrailDurationInput, string>> = {}
  if (hours === null || !Number.isSafeInteger(hourCount) || hourCount < 0)
    errors.hours = 'Saisissez un nombre entier d’heures, positif ou nul.'
  if (minutes === null || !Number.isInteger(minuteCount) || minuteCount < 0 || minuteCount > 59)
    errors.minutes = 'Saisissez un nombre entier de minutes compris entre 0 et 59.'
  if (errors.hours || errors.minutes) return { errors }
  if (!Number.isSafeInteger(seconds)) return { errors: { hours: 'Cette durée dépasse la valeur maximale enregistrable.' } }
  return { seconds: hours === '' && minutes === '' ? null : seconds }
}

export function formatTrailDuration(seconds: number) {
  if (seconds > 0 && seconds < 60) return `${seconds} s`
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  if (!hours) return `${minutes} min`
  return minutes ? `${hours} h ${minutes} min` : `${hours} h`
}
