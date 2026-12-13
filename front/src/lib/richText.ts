export const richMarks = ['bold', 'italic', 'underline', 'strike', 'sup', 'sub'] as const
export type RichMark = typeof richMarks[number]
export const defaultRichColor = 'neutral'
export const richColorPalette = {
  [defaultRichColor]: 'Noir ou blanc selon le thème',
  forest: 'Vert',
  brick: 'Rouge',
  ochre: 'Ocre',
  blue: 'Bleu',
  navy: 'Bleu marine',
  turquoise: 'Turquoise',
  orange: 'Orange',
  yellow: 'Jaune',
  purple: 'Violet',
  pink: 'Rose',
  brown: 'Marron',
  'neutral-muted': 'Gris foncé ou clair selon le thème',
} as const
// Le gris reste lisible et éditable dans les contenus déjà enregistrés.
export const richColors = { ...richColorPalette, gray: 'Gris' } as const
export type RichColor = keyof typeof richColors
export function isRichColor(value: string): value is RichColor {
  return Object.prototype.hasOwnProperty.call(richColors, value)
}
export const richAlignments = { left: 'Gauche', center: 'Centre', right: 'Droite', justify: 'Justifié' } as const

export type RichSegment = { text: string; marks?: RichMark[]; color?: RichColor; href?: string }
export type RichListItem = { segments: RichSegment[] }
export type BlockFormatting = {
  richText?: RichSegment[]
  richItems?: RichListItem[]
  alignment?: keyof typeof richAlignments
  ordered?: boolean
  start?: number
}

export const plainRichText = (segments: RichSegment[]) => segments.map(segment => segment.text).join('')

export function formattingError(format: BlockFormatting | undefined) {
  if (!format) return
  const { richText, richItems, start } = format
  if (start !== undefined && (!Number.isInteger(start) || start < 1 || start > 1000000))
    return 'Choisissez un numéro de départ de 1 à 1 000 000.'
  if (richText && (richText.length > 256 || Array.from(plainRichText(richText)).length > 16000))
    return 'Limitez le bloc à 16 000 caractères et 256 segments.'
  if (richItems && (richItems.length > 100 ||
    richItems.reduce((total, item) => total + item.segments.length, 0) > 1024 ||
    richItems.some(({ segments }) => segments.length > 256 || Array.from(plainRichText(segments)).length > 4000)))
    return 'Limitez la liste à 100 éléments de 4 000 caractères et à 1 024 segments au total.'
}
