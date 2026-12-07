/**
 * Catalogue des décorations événementielles : données pures, sans rendu graphique.
 * Les emplacements et la présence d'animations reflètent back/src/decorations/decoration-calendar.ts,
 * qui reste l'autorité lors de l'enregistrement.
 */

export const decorationPlacements = ['NAVBAR', 'BANNER', 'CORNERS', 'BACKGROUND', 'FOOTER', 'LOGO'] as const
export type DecorationPlacement = (typeof decorationPlacements)[number]

export const placementLabels: Record<DecorationPlacement, string> = {
  NAVBAR: 'Barre de navigation',
  BANNER: 'Bannière d’accueil',
  CORNERS: 'Cartes, boutons et encadrements',
  BACKGROUND: 'Arrière-plan',
  FOOTER: 'Pied de page',
  LOGO: 'Ornement du logo',
}

export type DecorationThemeId =
  | 'NOEL' | 'SAINT_NICOLAS' | 'NOUVEL_AN' | 'SAINT_VALENTIN' | 'CHANDELEUR' | 'PAQUES' | 'HALLOWEEN'
  | 'FETE_NATIONALE' | 'COMMEMORATION' | 'TARTELETTES' | 'PRINTEMPS' | 'ETE' | 'AUTOMNE' | 'HIVER'

export type DecorationTheme = {
  id: DecorationThemeId
  name: string
  description: string
  placements: readonly DecorationPlacement[]
  defaults: readonly DecorationPlacement[]
  animated: boolean
  message: string
}

const all = decorationPlacements
const withoutLogo = all.filter(placement => placement !== 'LOGO')

export const decorationThemes: readonly DecorationTheme[] = [
  { id: 'NOEL', name: 'Noël', description: 'Guirlande lumineuse, branches de sapin, boules et cristaux de neige et passage du traîneau.',
    placements: all, defaults: ['NAVBAR', 'BANNER', 'CORNERS', 'BACKGROUND', 'FOOTER', 'LOGO'], animated: true,
    message: 'Le CAPSC vous souhaite un joyeux Noël !' },
  { id: 'SAINT_NICOLAS', name: 'Saint-Nicolas', description: 'Mitre, crosse dorée, pains d’épices et petites étoiles.',
    placements: all, defaults: ['NAVBAR', 'BANNER', 'CORNERS', 'LOGO'], animated: true,
    message: 'Bonne fête de Saint-Nicolas !' },
  { id: 'NOUVEL_AN', name: 'Nouvel An', description: 'Étoiles dorées et argentées, rubans, feux d’artifice stylisés et confettis.',
    placements: withoutLogo, defaults: ['NAVBAR', 'BANNER', 'CORNERS', 'BACKGROUND', 'FOOTER'], animated: true,
    message: 'Bonne année à toutes et à tous !' },
  { id: 'SAINT_VALENTIN', name: 'Saint-Valentin', description: 'Cœurs, roses et pétales qui flottent doucement.',
    placements: withoutLogo, defaults: ['BANNER', 'CORNERS', 'BACKGROUND'], animated: true,
    message: 'Belle Saint-Valentin !' },
  { id: 'CHANDELEUR', name: 'Chandeleur', description: 'Crêpes dorées, poêle et frise gourmande.',
    placements: withoutLogo, defaults: ['NAVBAR', 'BANNER', 'CORNERS', 'BACKGROUND', 'FOOTER'], animated: true,
    message: 'Bonne Chandeleur !' },
  { id: 'PAQUES', name: 'Pâques', description: 'Œufs décorés, lapin, poussin, fleurs printanières et papillons.',
    placements: withoutLogo, defaults: ['NAVBAR', 'BANNER', 'CORNERS'], animated: true,
    message: 'Joyeuses Pâques !' },
  { id: 'HALLOWEEN', name: 'Halloween', description: 'Citrouilles, chauves-souris et toiles d’araignée, dans un esprit ludique.',
    placements: all, defaults: ['NAVBAR', 'BANNER', 'CORNERS'], animated: true,
    message: 'Joyeux Halloween !' },
  { id: 'FETE_NATIONALE', name: 'Fête nationale', description: 'Fanions bleu, blanc, rouge, cocardes et rubans tricolores.',
    placements: all, defaults: ['NAVBAR', 'BANNER', 'CORNERS', 'BACKGROUND', 'FOOTER'], animated: true,
    message: 'Bonne fête nationale !' },
  { id: 'COMMEMORATION', name: 'Commémorations', description: 'Bleuets de France et ruban tricolore, sobres et sans animation.',
    placements: ['NAVBAR', 'BANNER', 'CORNERS', 'FOOTER', 'LOGO'], defaults: ['NAVBAR', 'BANNER', 'CORNERS', 'FOOTER'], animated: false,
    message: 'Souvenons-nous.' },
  { id: 'TARTELETTES', name: 'Fête des tartelettes d’Arches', description: 'Tartelettes, fruits, fanions de fête de village et confettis légers.',
    placements: withoutLogo, defaults: ['NAVBAR', 'BANNER', 'CORNERS'], animated: true,
    message: 'Bonne fête des tartelettes !' },
  { id: 'PRINTEMPS', name: 'Passage au printemps', description: 'Branches fleuries, papillons et pétales flottants.',
    placements: withoutLogo, defaults: ['BANNER', 'CORNERS', 'BACKGROUND'], animated: true,
    message: 'Bienvenue au printemps !' },
  { id: 'ETE', name: 'Passage à l’été', description: 'Soleil, tournesols et touches lumineuses.',
    placements: withoutLogo, defaults: ['BANNER', 'CORNERS'], animated: true,
    message: 'Bel été à toutes et à tous !' },
  { id: 'AUTOMNE', name: 'Passage à l’automne', description: 'Feuilles mortes, châtaignes et branches automnales.',
    placements: withoutLogo, defaults: ['BANNER', 'CORNERS', 'BACKGROUND'], animated: true,
    message: 'Bienvenue à l’automne !' },
  { id: 'HIVER', name: 'Passage à l’hiver', description: 'Branches givrées, cristaux de neige et ornements hivernaux.',
    placements: withoutLogo, defaults: ['BANNER', 'CORNERS', 'BACKGROUND'], animated: true,
    message: 'Bienvenue en hiver !' },
]

const byId = new Map(decorationThemes.map(theme => [theme.id, theme]))

export function decorationTheme(id: unknown): DecorationTheme | undefined {
  return typeof id === 'string' ? byId.get(id as DecorationThemeId) : undefined
}

/** Décoration publique telle que renvoyée par GET /decorations/active, ou aperçu local. */
export type ActiveDecoration = {
  theme: DecorationThemeId
  message: string
  placements: DecorationPlacement[]
  animations: boolean
}

export type DecorationView = {
  theme: DecorationTheme
  message: string
  placements: ReadonlySet<DecorationPlacement>
  animate: boolean
}

/**
 * Ce qui est réellement affiché : le choix du visiteur l'emporte (décorations masquées, animations
 * coupées), la réduction des mouvements du système ou du site coupe aussi les animations.
 */
export function decorationView(decoration: ActiveDecoration | null | undefined, preferences: {
  decorations: boolean; animations: boolean; reducedMotion: boolean
}): DecorationView | null {
  const theme = decorationTheme(decoration?.theme)
  if (!decoration || !theme || !preferences.decorations) return null
  return {
    theme,
    message: decoration.message,
    placements: new Set(decoration.placements.filter(placement => theme.placements.includes(placement))),
    animate: decoration.animations && theme.animated && preferences.animations && !preferences.reducedMotion,
  }
}

/** Aperçu transmis par l'URL à un nouvel onglet : uniquement des valeurs connues du catalogue. */
export function parsePreview(value: unknown): ActiveDecoration | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Record<string, unknown>
  const theme = decorationTheme(candidate.theme)
  if (!theme || typeof candidate.message !== 'string' || !Array.isArray(candidate.placements)) return null
  return {
    theme: theme.id,
    // Même règle que le serveur : texte simple, une ligne, 120 caractères.
    message: Array.from(candidate.message.replace(/[<>\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim()).slice(0, 120).join(''),
    placements: theme.placements.filter(placement => (candidate.placements as unknown[]).includes(placement)),
    animations: candidate.animations === true && theme.animated,
  }
}
