import { createContext, useContext, useEffect, useId, useMemo } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { X } from 'lucide-react'
import { useCurrentUser } from '../lib/auth'
import { usePageVisible } from '../hooks/usePageVisible'
import { useAffichage } from '../components/layout/Affichage'
import { useThemeArt } from './art'
import type { BannerAnchor, BannerFrame, BannerGarland, GarlandStyle, ParticleStyle, ThemeArt } from './art'
import { DecorationPassage } from './passage'
import { decodePreview, previewParam, setDecorationPreview, startDecorationSync, useDecorationState } from './store'
import { decorationView } from './themes'
import type { DecorationPlacement, DecorationThemeId, DecorationView } from './themes'

/**
 * Moteur de rendu commun : le site public et l'aperçu administrateur utilisent les mêmes composants.
 * Chaque emplacement est indépendant, purement décoratif (aria-hidden, sans pointeur ni focus) et
 * ne rend rien quand le thème actif ne le prévoit pas : aucune couche vide n'est ajoutée.
 */

/** Décoration visible pour ce visiteur : aperçu (administrateurs uniquement) ou programmation active. */
function useDecorationView(): DecorationView | null {
  const { decoration, preview } = useDecorationState()
  const user = useCurrentUser()
  const { decorations, animationsDecoratives, reduireAnimations } = useAffichage()
  const shown = preview && user?.role === 'administrateur' ? preview : decoration
  return useMemo(() => decorationView(shown, {
    decorations, animations: animationsDecoratives, reducedMotion: reduireAnimations,
  }), [shown, decorations, animationsDecoratives, reduireAnimations])
}

const DecorationContext = createContext<{
  view: DecorationView | null
  art?: ThemeArt
  visible: boolean
}>({ view: null, visible: true })

export function DecorationProvider({ children }: { children: ReactNode }) {
  const view = useDecorationView()
  const art = useThemeArt(view?.theme.id)
  const visible = usePageVisible()
  const state = useMemo(() => ({ view, art, visible }), [view, art, visible])
  return <DecorationContext.Provider value={state}>{children}</DecorationContext.Provider>
}

function usePlacement(placement: DecorationPlacement) {
  const { view, art } = useContext(DecorationContext)
  return view?.placements.has(placement) && art ? { view, art } : null
}

/** Racine d'une couche décorative : animations seulement si autorisées, suspendues onglet masqué. */
function Layer({ view, className, style, children }: { view: DecorationView; className: string; style?: CSSProperties; children: ReactNode }) {
  const { visible } = useContext(DecorationContext)
  return <div aria-hidden="true" data-deco-theme={view.theme.id} data-paused={visible ? undefined : ''}
    className={`deco-root pointer-events-none select-none ${view.animate ? 'deco-animate' : ''} ${className}`} style={style}>
    {children}
  </div>
}

const svgProps = { 'aria-hidden': true, focusable: false } as const

/** Guirlande ou frise répétée sur toute la largeur, sans déformation (recadrage centré). */
export function Strip({ style, height, className = '', scale = 1 }: { style: GarlandStyle; height: number; className?: string; scale?: number }) {
  const id = useId()
  const count = 12
  const spacing = style.spacing * scale
  const sag = style.sag * scale
  const width = spacing * count
  const top = style.sag ? 2 : height / 2
  return <svg {...svgProps} className={`block w-full ${className}`} height={height}>
    <defs>
      <pattern id={id} width={width} height={height} patternUnits="userSpaceOnUse">
        {style.line && <path fill="none" stroke={style.line} strokeWidth={1.6} d={Array.from({ length: count }, (_, index) => {
          const start = index * spacing
          return `M${start} ${top}Q${start + spacing / 2} ${top + sag * 2} ${start + spacing} ${top}`
        }).join('')} />}
        {Array.from({ length: count }, (_, index) =>
          <g key={index} transform={`translate(${index * spacing + spacing / 2} ${top + sag}) scale(${scale})`}>{style.item(index)}</g>)}
      </pattern>
    </defs>
    <rect width="100%" height="100%" fill={`url(#${id})`} />
  </svg>
}

/** Alignement de chaque pièce sur son angle ; les bords sont rognés symétriquement, jamais étirés. */
const pieceAlignment: Record<BannerAnchor, string> = {
  'top-left': 'xMinYMin meet',
  'top-right': 'xMaxYMin meet',
  'bottom-left': 'xMinYMax meet',
  'bottom-right': 'xMaxYMax meet',
  top: 'xMidYMin slice',
  bottom: 'xMidYMax slice',
}

/**
 * Guirlande tendue d'un angle supérieur à l'autre. Le fil seul suit la largeur réelle (trait non
 * déformé) ; chaque motif garde ses proportions et se place sur l'arc par calcul.
 */
function FrameGarland({ garland }: { garland: BannerGarland }) {
  const anchor = 1.5
  const swags = Array.from({ length: garland.swags }, (_, swag) => {
    const start = (swag * 100) / garland.swags
    const end = ((swag + 1) * 100) / garland.swags
    return { start, end, path: `M${start} ${anchor}Q${(start + end) / 2} ${anchor + garland.sag * 2} ${end} ${anchor}` }
  })
  // Sur un arc de Bézier quadratique symétrique : x linéaire, y = ancrage + 4·flèche·t·(1 − t).
  const items = swags.flatMap(({ start, end }, swag) => Array.from({ length: garland.count }, (_, index) => {
    const t = (index + 0.5) / garland.count
    return { key: swag * garland.count + index, x: start + (end - start) * t, y: anchor + 4 * garland.sag * t * (1 - t) }
  }))
  return <>
    <svg {...svgProps} viewBox="0 0 100 100" preserveAspectRatio="none" className="deco-garland-line">
      <path d={swags.map(swag => swag.path).join('')} fill="none" stroke={garland.line} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
    </svg>
    {items.map(item => <svg key={item.key} {...svgProps} viewBox="-12 0 24 24" className="deco-garland-item"
      style={{ left: `${item.x}%`, top: `${item.y}%`, '--size': `${garland.size}cqh` } as CSSProperties}>
      {garland.item(item.key)}
    </svg>)}
  </>
}

/** Décor du cadre : remplit son conteneur positionné, dont la hauteur sert d'unité (cqh). */
export function BannerFrameArt({ frame, className = '' }: { frame: BannerFrame; className?: string }) {
  return <div className={`deco-frame-art ${className}`}>
    {frame.garland && <FrameGarland garland={frame.garland} />}
    {frame.pieces.map((piece, index) => <svg key={index} {...svgProps} viewBox={`0 0 ${piece.box[0]} ${piece.box[1]}`}
      preserveAspectRatio={pieceAlignment[piece.at]} className="deco-piece" data-at={piece.at} data-wide={piece.wide ? '' : undefined}
      style={{ '--h': `${piece.height}cqh`, '--ratio': piece.box[0] / piece.box[1] } as CSSProperties}>
      {piece.art}
    </svg>)}
  </div>
}

export function Emblem({ theme, className = '' }: { theme: DecorationThemeId; className?: string }) {
  const art = useThemeArt(theme)
  return <svg {...svgProps} viewBox="-13 -13 26 26" className={className}>{art?.emblem}</svg>
}

/** Guirlande le long du haut de la barre de navigation, derrière ses liens. */
export function DecorationGarland() {
  const placement = usePlacement('NAVBAR')
  if (!placement?.art.garland) return null
  return <Layer view={placement.view} className="deco-navbar absolute inset-x-0 top-0 overflow-hidden">
    <Strip style={placement.art.garland} height={23} scale={0.76} />
  </Layer>
}

/** Ornement posé sur le coin du logo ; le fichier du logo n'est jamais modifié. */
export function DecorationLogo() {
  const placement = usePlacement('LOGO')
  if (!placement?.art.logo) return null
  return <Layer view={placement.view} className="absolute -left-2 -top-2 h-7 w-7 sm:-left-3 sm:-top-3 sm:h-9 sm:w-9">
    <svg {...svgProps} viewBox="-14 -14 28 28" className="h-full w-full overflow-visible">{placement.art.logo}</svg>
  </Layer>
}

/**
 * Décor du pied de page, placé à l'intérieur du footer existant : sa hauteur ne change jamais.
 * Uniquement une frise légère et abstraite dans sa marge haute, derrière les liens : aucune
 * illustration figurative à cet endroit.
 */
export function DecorationFooter() {
  const placement = usePlacement('FOOTER')
  if (!placement?.art.footer) return null
  return <Layer view={placement.view} className="deco-footer">
    <div className="deco-footer-strip"><Strip style={placement.art.footer} height={22} /></div>
  </Layer>
}

/**
 * Décor des marges latérales de la page, en desktop large uniquement (CSS) : motif vertical répété
 * sur toute la hauteur de la fenêtre, à gauche et en miroir à droite, sous l'en-tête et derrière le
 * pied de page. Le repère suit la largeur de la marge : aucune déformation.
 */
function DecorationSides({ view, sides }: { view: DecorationView; sides: ThemeArt['sides'] }) {
  const id = useId()
  return <Layer view={view} className="deco-sides">
    {(['start', 'end'] as const).map(side => <svg key={side} {...svgProps} viewBox="0 0 120 3000"
      preserveAspectRatio="xMinYMin slice" className={`deco-side deco-side-${side}`}>
      {/* Le côté droit est décalé d'une demi-répétition pour éviter un reflet trop parfait. */}
      <defs><pattern id={`${id}${side}`} width={120} height={sides.tile} patternUnits="userSpaceOnUse"
        patternTransform={side === 'end' ? `translate(0 ${sides.tile / 2})` : undefined}>{sides.art}</pattern></defs>
      <rect width={120} height={3000} fill={`url(#${id}${side})`} />
    </svg>)}
  </Layer>
}

/** Décor du cadre de la photographie d'accueil (ou de la bannière entière, sans photographie). */
export function DecorationBanner() {
  const placement = usePlacement('BANNER')
  if (!placement) return null
  const { art, view } = placement
  return <Layer view={view} className="deco-banner absolute inset-0 z-[1] overflow-hidden"
    style={{ '--deco-accent': art.accent } as CSSProperties}>
    <BannerFrameArt frame={art.banner} />
  </Layer>
}

export function DecorationFrame({ variant = 'article', index = 0 }: { variant?: 'article' | 'featured' | 'section'; index?: number }) {
  const placement = usePlacement('CORNERS')
  if (!placement) return null
  const { art, view } = placement
  const card = art.cards[index % art.cards.length]
  return <Layer view={view} className={`deco-frame deco-frame-${variant}`}
    style={{ '--deco-accent': art.accent } as CSSProperties}>
    {variant === 'section'
      ? <svg {...svgProps} viewBox="0 0 64 28" className="deco-section-art">
        <path d="M1 22c19 0 24-11 38-11h16m-21 7h27M55 5l4-4m-1 16 5 5" fill="none"
          stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
        <path d="M49 10l3 3-3 3-3-3z" fill="currentColor" />
      </svg>
      : <>
        {card.start && <svg {...svgProps} viewBox="0 0 100 52" className="deco-card-art deco-card-start">{card.start}</svg>}
        {card.end && <svg {...svgProps} viewBox="0 0 100 52" className="deco-card-art deco-card-end">{card.end}</svg>}
      </>}
  </Layer>
}

/** Petit détail de bordure qui laisse libres l'icône, le libellé et la zone cliquable. */
export function DecorationAction() {
  const placement = usePlacement('CORNERS')
  if (!placement) return null
  return <svg {...svgProps} viewBox="-12 -12 24 24" className="deco-action" data-deco-theme={placement.view.theme.id}
    style={{ '--deco-accent': placement.art.accent } as CSSProperties}>
    {placement.art.action}
  </svg>
}

/** Message facultatif : véritable texte, affiché une seule fois, sur la page d'accueil. */
export function DecorationMessage() {
  const { view } = useContext(DecorationContext)
  if (!view?.message) return null
  return <p className="deco-message mb-3 inline-flex max-w-full items-center gap-2 rounded-full border border-white/30 bg-white/10 py-1 pl-1.5 pr-3 text-sm font-bold text-white sm:text-base">
    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white/90"><Emblem theme={view.theme.id} className="h-5 w-5" /></span>
    <span className="min-w-0 [overflow-wrap:anywhere]">{view.message}</span>
  </p>
}

/** Position stable et répartie d'une particule, sans hasard : rien ne change d'un rendu à l'autre. */
function seeded(index: number, salt: number) {
  const value = Math.sin(index * 127.1 + salt * 311.7) * 43758.5453
  return value - Math.floor(value)
}

function Particles({ style }: { style: ParticleStyle }) {
  const particles = useMemo(() => Array.from({ length: style.count }, (_, index) => {
    const mobileCount = style.mobileCount ?? Math.ceil(style.count * 0.65)
    const [minSize, maxSize] = style.size ?? [12, 29]
    const duration = (style.motion === 'drift' ? 28 : style.motion === 'twinkle' ? 5 : 17) + seeded(index, 3) * 15
    const position = (count: number) => `${((index + seeded(index, 1)) / count) * 100}vw`
    return {
      index,
      mobile: index < mobileCount,
      style: {
        '--x': position(style.count),
        '--mobile-x': position(mobileCount),
        '--y': `${seeded(index, 2) * 92}dvh`,
        '--d': `${duration}s`,
        '--delay': `${-seeded(index, 4) * duration}s`,
        '--dx': `${(seeded(index, 5) - 0.5) * 18}vw`,
        '--size': `${minSize + seeded(index, 6) * (maxSize - minSize)}px`,
        '--alpha': 0.45 + seeded(index, 7) * 0.5,
        '--rotation': `${(seeded(index, 8) - 0.5) * 200}deg`,
      } as CSSProperties,
    }
  }), [style])
  return particles.map(particle => <span key={particle.index} data-mobile={particle.mobile ? '' : undefined}
    className={`deco-particle deco-m-${style.motion}`} style={particle.style}>
    <span className="deco-particle-inner">
      <svg {...svgProps} viewBox="-12 -12 24 24" className="h-full w-full overflow-visible">{style.shape(particle.index)}</svg>
    </span>
  </span>)
}

/** Couches persistantes de la mise en page, indépendantes de la navigation React. */
export function DecorationPage() {
  useEffect(() => startDecorationSync(), [])
  const { contrasteRenforce } = useAffichage()
  const { view, art } = useContext(DecorationContext)
  const background = usePlacement('BACKGROUND')
  const corners = usePlacement('CORNERS')
  return <>
    <PreviewIntake />
    {corners && <DecorationSides view={corners.view} sides={corners.art.sides} />}
    {!contrasteRenforce && background?.art.particles && <Layer view={background.view} className="deco-background fixed inset-0 -z-10 overflow-hidden">
      <Particles style={background.art.particles} />
    </Layer>}
    {!contrasteRenforce && view?.animate && art?.passage && (background || corners || view.placements.has('BANNER')) &&
      <DecorationPassage key={view.theme.id} theme={view.theme.id} passage={art.passage} />}
  </>
}

/** Réception d'un aperçu ouvert depuis l'administration : conservé pour cet onglet, puis retiré de l'URL. */
function PreviewIntake() {
  const [params, setParams] = useSearchParams()
  const encoded = params.get(previewParam)
  useEffect(() => {
    if (encoded === null) return
    const preview = decodePreview(encoded)
    if (preview) setDecorationPreview(preview)
    setParams(current => { current.delete(previewParam); return current }, { replace: true })
  }, [encoded, setParams])
  return null
}

/** Bandeau signalant un aperçu : il n'est visible que de l'administrateur, dans cet onglet. */
export function DecorationPreviewBar() {
  const { preview } = useDecorationState()
  const user = useCurrentUser()
  if (!preview || user?.role !== 'administrateur') return null
  return <div role="status" className="bg-ocre-pale border-b border-line">
    <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm text-bark">
      <span className="inline-flex items-center gap-2 font-bold">
        <Emblem theme={preview.theme} className="h-5 w-5" />
        Aperçu de décoration : visible uniquement dans cet onglet, rien n’est publié.
      </span>
      <button type="button" onClick={() => setDecorationPreview(null)}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 font-bold text-forest underline underline-offset-4 hover:bg-white">
        <X aria-hidden="true" className="h-4 w-4" /> Quitter l’aperçu
      </button>
    </div>
  </div>
}
