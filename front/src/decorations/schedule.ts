import { decorationTheme } from './themes.ts'
import type { ActiveDecoration, DecorationThemeId } from './themes.ts'

export const maxDecorationMessage = 120
export type FormMode = 'IMMEDIATE' | 'SCHEDULED'
type Period = { startDate: string; endDate: string | null }

export type DecorationSchedule = ActiveDecoration & Period & {
  id: string
  enabled: boolean
  state: 'active' | 'upcoming' | 'finished' | 'disabled'
  updatedAt: string
}

export type DecorationList = { today: string; activeId: string | null; schedules: DecorationSchedule[] }
export type ScheduleForm = ActiveDecoration & { mode: FormMode; startDate: string; endDate: string }

const parisFormat = new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' })
export const parisToday = (now = new Date()) => parisFormat.format(now)

function isCivilDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

const frenchDate = (date: string) => date.split('-').reverse().join('/')
export function formatPeriod(startDate: string, endDate: string | null) {
  if (!endDate) return `depuis le ${frenchDate(startDate)}, jusqu’à désactivation`
  return startDate === endDate ? `le ${frenchDate(startDate)}` : `du ${frenchDate(startDate)} au ${frenchDate(endDate)}`
}

/**
 * Prochaine occurrence de la période suggérée d'un thème, à partir d'aujourd'hui : celle de
 * l'année en cours si elle n'est pas terminée, sinon celle de l'année suivante. Une période déjà
 * commencée démarre aujourd'hui. Sans suggestion, la programmation porte sur le jour même.
 */
export function suggestedPeriod(id: DecorationThemeId, today: string) {
  const suggestion = decorationTheme(id)?.suggestedPeriod
  if (!suggestion) return { startDate: today, endDate: today }
  const year = Number(today.slice(0, 4)) + (`${today.slice(0, 4)}-${suggestion.end}` < today ? 1 : 0)
  const startDate = `${year}-${suggestion.start}`
  return { startDate: startDate < today ? today : startDate, endDate: `${year}-${suggestion.end}` }
}

export function initialForm(id: DecorationThemeId, today: string, immediate = false): ScheduleForm {
  const theme = decorationTheme(id)!
  return {
    theme: id, message: '', placements: [...theme.placements], animations: theme.animated,
    mode: immediate ? 'IMMEDIATE' : 'SCHEDULED', ...suggestedPeriod(id, today),
  }
}

export function formFromSchedule(schedule: DecorationSchedule): ScheduleForm {
  return {
    theme: schedule.theme, message: schedule.message, placements: schedule.placements, animations: schedule.animations,
    mode: schedule.endDate ? 'SCHEDULED' : 'IMMEDIATE', startDate: schedule.startDate, endDate: schedule.endDate ?? '',
  }
}

export function formRule(form: ScheduleForm, today: string): Period {
  return form.mode === 'IMMEDIATE' ? { startDate: today, endDate: null } : { startDate: form.startDate, endDate: form.endDate }
}

export function findConflict(period: Period, schedules: readonly DecorationSchedule[], today: string) {
  const other = schedules.find(schedule => schedule.enabled
    && (!period.endDate || (period.endDate >= today && period.endDate >= schedule.startDate))
    && (!schedule.endDate || (schedule.endDate >= today && schedule.endDate >= period.startDate)))
  return other ? { other, theirs: formatPeriod(other.startDate, other.endDate) } : null
}

export function schedulePayload(form: ScheduleForm) {
  const theme = decorationTheme(form.theme)!
  return {
    theme: form.theme, mode: form.mode, message: form.message.trim(),
    placements: form.placements.filter(placement => theme.placements.includes(placement)),
    animations: theme.animated && form.animations,
    ...(form.mode === 'SCHEDULED' ? { startDate: form.startDate, endDate: form.endDate } : {}),
  }
}

export function validateForm(form: ScheduleForm, today: string): Partial<Record<keyof ScheduleForm, string>> {
  const errors: Partial<Record<keyof ScheduleForm, string>> = {}
  const theme = decorationTheme(form.theme)
  if (!theme) errors.theme = 'Choisissez un thème du catalogue.'
  if (!form.placements.some(placement => theme?.placements.includes(placement)))
    errors.placements = 'Choisissez au moins un emplacement décoré.'
  const message = form.message.trim()
  if (Array.from(message).length > maxDecorationMessage) errors.message = `Le message est limité à ${maxDecorationMessage} caractères.`
  else if (/[<>\p{Cc}\p{Cf}]/u.test(message.replace(/\s/g, ' '))) errors.message = 'Utilisez du texte simple, sans balise.'
  if (form.mode === 'IMMEDIATE') return errors

  if (!isCivilDate(form.startDate)) errors.startDate = 'Saisissez une date de début valide.'
  if (!isCivilDate(form.endDate)) errors.endDate = 'Saisissez une date de fin valide.'
  if (errors.startDate || errors.endDate) return errors
  if (form.endDate < form.startDate) errors.endDate = 'La date de fin doit être identique ou postérieure à la date de début.'
  else if (form.endDate < today) errors.endDate = 'Choisissez une date de fin à partir d’aujourd’hui.'
  return errors
}
