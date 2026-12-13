import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { DecorationThemeId } from './themes'

export type GarlandStyle = {
  /** Couleur du fil ; absent pour une frise sans fil. */
  line?: string
  /** Écart entre deux motifs, en pixels. */
  spacing: number
  /** Flèche du fil entre deux points d'accroche. */
  sag: number
  item: (index: number) => ReactNode
}

export type ParticleStyle = {
  /** fall : chute lente ; rise : montée lente ; twinkle : scintillement sur place ; drift : vol horizontal. */
  motion: 'fall' | 'rise' | 'twinkle' | 'drift'
  count: number
  mobileCount?: number
  size?: readonly [min: number, max: number]
  shape: (index: number) => ReactNode
}

/** Angle ou bord de la photographie auquel une pièce est accrochée. */
export type BannerAnchor = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'top' | 'bottom'

/**
 * Pièce dessinée pour un emplacement précis du cadre. Sa hauteur suit celle de la photographie
 * (unités cqh) et sa largeur découle de son repère : aucune déformation. Les bords (top, bottom)
 * occupent toute la largeur ; le dessin, plus large que nécessaire, est rogné de part et d'autre.
 */
export type BannerPiece = {
  at: BannerAnchor
  /** Repère de dessin [largeur, hauteur], origine en haut à gauche. */
  box: readonly [number, number]
  /** Hauteur, en pourcentage de la hauteur de la photographie. */
  height: number
  art: ReactNode
  /** Masquée lorsque la photographie est étroite (mobile) pour garder le centre lisible. */
  wide?: boolean
}

/** Guirlande tendue d'un angle supérieur à l'autre, motifs suspendus le long du fil. */
export type BannerGarland = {
  line: string
  /** Nombre d'arcs entre les deux angles. */
  swags: number
  /** Flèche de chaque arc, en pourcentage de la hauteur. */
  sag: number
  /** Motifs par arc. */
  count: number
  /** Taille d'un motif (repère 24 × 24), en pourcentage de la hauteur. */
  size: number
  item: (index: number) => ReactNode
}

export type BannerFrame = { garland?: BannerGarland; pieces: readonly BannerPiece[] }

export type Passage = {
  duration: number
  image?: string
  illustration?: ReactNode
  reverse?: boolean
  /** bottom : le personnage marche sur le bas de la fenêtre ; sinon il la traverse en hauteur. */
  position?: 'bottom'
  /**
   * Feux d'artifice dessinés sur un canevas : couleurs principales des gerbes (assez soutenues pour
   * rester visibles sur fond clair) et couleurs secondaires mêlées à chaque gerbe (blancs, ors).
   */
  fireworks?: { colors: readonly string[]; sparkles: readonly string[] }
}

export type ThemeArt = {
  /** Emblème 24 × 24 centré sur l'origine (message, catalogue). */
  emblem: ReactNode
  accent: string
  /** Détail de bouton, centré dans un repère de 24 × 24. */
  action: ReactNode
  /** Décor du cadre de la photographie d'accueil : bords et angles, centre dégagé. */
  banner: BannerFrame
  /**
   * Décor des marges latérales en desktop large : motif dessiné le long du bord gauche dans un
   * repère de largeur 120 et de hauteur `tile`, répété verticalement ; le côté droit en est le miroir.
   */
  sides: { tile: number; art: ReactNode }
  /** Compositions complètes, libres de choisir leur bord, dans deux repères de 100 × 52. */
  cards: readonly [
    { start?: ReactNode; end?: ReactNode },
    ...{ start?: ReactNode; end?: ReactNode }[],
  ]
  garland?: GarlandStyle
  /** Frise légère du pied de page : motifs abstraits uniquement (points, étincelles, flocons…). */
  footer?: GarlandStyle
  particles?: ParticleStyle
  /** Ornement du logo, repère 24 × 24 centré. */
  logo?: ReactNode
  passage?: Passage
}

const loaders = import.meta.glob<{ default: ThemeArt }>('./art/[A-Z]*.tsx')
const cache = new Map<DecorationThemeId, Promise<ThemeArt>>()

/** La page publique charge uniquement les SVG du thème visible. */
export function useThemeArt(theme: DecorationThemeId | undefined) {
  const [loaded, setLoaded] = useState<{ theme: DecorationThemeId; art: ThemeArt }>()
  useEffect(() => {
    if (!theme) return
    let current = true
    let pending = cache.get(theme)
    if (!pending) {
      pending = loaders[`./art/${theme}.tsx`]().then(module => module.default)
      cache.set(theme, pending)
    }
    void pending.then(art => {
      if (current) setLoaded({ theme, art })
    }).catch(() => { if (cache.get(theme) === pending) cache.delete(theme) })
    return () => { current = false }
  }, [theme])
  return loaded?.theme === theme ? loaded?.art : undefined
}
