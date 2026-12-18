import type { Block } from '../types'
import { parisDay } from './article-date.ts'
import { estLienAutorise, youtubeId } from './contentLinks.ts'
import { formattingError } from './richText.ts'

/**
 * Validation de l'éditeur d'article, avant envoi à l'API.
 *
 * Elle sert l'ergonomie : afficher toutes les erreurs à côté des champs concernés et placer le focus sur la
 * première. L'API reste l'autorité et revalide tout ; certaines règles ne sont vérifiées qu'à la publication.
 * Les clés du résultat sont les identifiants HTML des champs, utilisés pour le focus et `aria-describedby`.
 */
export type ArticleValidationMode = 'draft' | 'publish' | 'schedule' | 'reprogram'

export type ArticleValidationInput = {
  titre: string
  blocks: Block[]
  editorialDate: string | null
  /** Date éditoriale à l'ouverture : une date future déjà enregistrée reste acceptée telle quelle. */
  initialEditorialDate: string | null
  dateProgrammation: string
  /** Identifiant du champ de date de programmation (il diffère quand l'article est déjà programmé). */
  dateFieldId: string
  /** Article déjà programmé : un simple enregistrement doit garder une version publiable. */
  scheduled: boolean
  /** Identifiant du champ de durée invalide en cours de saisie, par bloc de randonnée. */
  invalidDurationFields: Record<string, string | undefined>
}

export function articleValidationErrors(
  mode: ArticleValidationMode | null,
  input: ArticleValidationInput,
  now = new Date(),
): Record<string, string> {
  const { titre, blocks, editorialDate, dateProgrammation, dateFieldId } = input
  const errors: Record<string, string> = {}
  if (!mode) return errors
  if ((mode === 'schedule' || mode === 'reprogram') && !(new Date(dateProgrammation).getTime() > now.getTime()))
    errors[dateFieldId] = 'Choisissez une date et une heure de publication futures.'
  // Reprogrammer ne modifie que la date : le contenu a déjà été validé lors de la programmation.
  if (mode === 'reprogram') return errors
  if (editorialDate && editorialDate > parisDay(now) && editorialDate !== input.initialEditorialDate)
    errors['art-date-editoriale'] = 'Choisissez une date passée ou la date du jour.'
  // Un brouillon peut rester incomplet ; une version destinée à être publiée, non.
  const publication = mode !== 'draft' || input.scheduled
  if (publication && !titre.trim()) errors['art-titre'] = 'Renseignez le titre de l’article.'
  Object.assign(errors, blockValidationErrors(blocks, { publication, invalidDurationFields: input.invalidDurationFields }))
  return errors
}

/**
 * Erreurs des blocs, communes à l'éditeur d'article et à celui de la page « L'association ».
 * `publication` ajoute les règles d'un contenu publié (blocs complets) : toujours vraie pour la page
 * Association, publiée dès son enregistrement.
 */
export function blockValidationErrors(blocks: Block[], { publication, invalidDurationFields = {} }: {
  publication: boolean
  /** Identifiant du champ de durée invalide en cours de saisie, par bloc de randonnée. */
  invalidDurationFields?: Record<string, string | undefined>
}): Record<string, string> {
  const errors: Record<string, string> = {}
  for (const block of blocks) {
    const richError = formattingError(block.format)
    if (richError) errors[`blk-${block.id}`] = richError
    const url = block.url?.trim() ?? ''
    if (block.type === 'image' && (!block.mediaId || (!block.decorative && !block.alt?.trim())))
      errors[`blk-alt-${block.id}`] = 'Choisissez une image et renseignez son texte alternatif.'
    if (block.type === 'carrousel') {
      const slides = block.slides ?? []
      if (publication && slides.length < 2) errors[`blk-${block.id}-slides`] = 'Ajoutez au moins deux images au carrousel.'
      slides.forEach((slide, index) => {
        if (!slide.decorative && !slide.alt.trim()) errors[`blk-${block.id}-slide-${index}-alt`] = 'Renseignez le texte alternatif de l’image.'
      })
    }
    if (block.type === 'pdf') {
      if (!block.mediaId || !block.text?.trim()) errors[`blk-${block.id}-pdf-title`] = 'Choisissez un PDF et renseignez son titre.'
      else if (block.pdf?.display === false && block.pdf.download === false)
        errors[`blk-${block.id}-pdf-access`] = 'Activez la consultation ou le téléchargement.'
    }
    if (block.type === 'document' && publication && !block.document?.items.length)
      errors[`blk-${block.id}-documents`] = 'Ajoutez au moins un document.'
    if (block.type === 'video' && (url ? !youtubeId(url) : publication))
      errors[`blk-${block.id}`] = url ? 'Saisissez une adresse YouTube valide.' : 'Renseignez l’adresse de la vidéo YouTube.'
    if (block.type === 'lien' && (url ? !estLienAutorise(url) : publication))
      errors[`blk-url-${block.id}`] = url ? 'Saisissez une adresse de lien valide.' : 'Renseignez l’adresse du lien.'
    if (block.type === 'liste' && !block.format?.richItems) {
      const items = block.items?.filter(item => item.trim()) ?? []
      if (items.length > 100 || items.some(item => Array.from(item).length > 4000))
        errors[`blk-${block.id}`] = 'Limitez la liste à 100 éléments de 4 000 caractères chacun.'
    }
    if (block.type === 'randonnee') {
      const champDureeInvalide = invalidDurationFields[block.id]
      if (champDureeInvalide) errors[champDureeInvalide] = 'Vérifiez la durée de la randonnée.'
      if (publication && !block.trail?.name.trim()) errors[`blk-${block.id}-name`] = 'Renseignez le nom du parcours.'
      if (publication && !block.mediaId) errors[`blk-${block.id}-file`] = 'Importez ou choisissez un fichier GPX.'
      const trail = block.trail
      if (trail) {
        for (const champ of ['distance', 'elevationGain', 'elevationLoss'] as const) {
          if (trail[champ] != null && trail[champ] < 0)
            errors[`blk-${block.id}-${champ}`] = 'Saisissez un nombre positif ou nul.'
        }
        if (trail.durationSeconds != null && (!Number.isSafeInteger(trail.durationSeconds) || trail.durationSeconds < 0))
          errors[`blk-${block.id}-duration-hours`] = 'Vérifiez la durée de la randonnée.'
        if (trail.elevationMin != null && trail.elevationMax != null && trail.elevationMax < trail.elevationMin)
          errors[`blk-${block.id}-elevationMax`] = 'Saisissez une altitude supérieure ou égale au minimum.'
        if (trail.departureAt && trail.arrivalAt && Date.parse(trail.arrivalAt) < Date.parse(trail.departureAt))
          errors[`blk-${block.id}-arrivalAt`] = 'Saisissez une arrivée postérieure ou égale au départ.'
      }
    }
    if (block.type === 'localisation') {
      const { latitude, longitude } = block.location ?? {}
      if ((latitude != null && Math.abs(latitude) > 90) || (longitude != null && Math.abs(longitude) > 180))
        errors[`blk-${block.id}-latitude`] = 'Saisissez une latitude entre −90 et 90 et une longitude entre −180 et 180.'
      else if (publication && (latitude == null || longitude == null))
        errors[`blk-${block.id}-latitude`] = 'Placez le marqueur en recherchant l’adresse ou en saisissant les coordonnées.'
    }
  }
  return errors
}
