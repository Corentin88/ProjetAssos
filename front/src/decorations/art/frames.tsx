import type { ReactNode } from 'react'
import {
  Acorn, AutumnBranch, BlossomBranch, Bauble, Butterfly, Chestnut, Cornflower, FirBranch, Flower, FoldedCrepe, Holly,
  Icicle, MapleLeaf, OakLeaf, Rose, Snowflake, Web, red, gold,
} from './motifs'
import frenchFlag from './french-flag.svg?url&no-inline'

/**
 * Pièces de cadre réutilisables pour la photographie d'accueil. Chaque angle est dessiné depuis
 * l'origine (0, 0) de son repère, collée à l'angle de la photographie ; les bords sont des frises
 * larges, au motif régulier, que le moteur rogne au centre selon la largeur disponible.
 */

/** Même dessin pour l'angle opposé : symétrie horizontale dans un repère de largeur donnée. */
export function Mirror({ width, children }: { width: number; children: ReactNode }) {
  return <g transform={`translate(${width} 0) scale(-1 1)`}>{children}</g>
}

/** Valeur pseudo-aléatoire stable : le décor est identique à chaque rendu. */
export function seeded(index: number, salt = 0) {
  const value = Math.sin(index * 91.7 + salt * 47.3) * 43758.5453
  return value - Math.floor(value)
}

/** Profil de colline irrégulier sur une largeur de 1000 ; base au bas du repère. */
function hills(height: number, base: number, amplitude: number, seed: number) {
  let path = `M0 ${height}V${base}`
  for (let x = 0; x < 1000; x += 50) {
    const top = base - amplitude * (0.35 + seeded(x, seed) * 0.65)
    path += `Q${x + 25} ${top.toFixed(1)} ${x + 50} ${(base - seeded(x + 50, seed + 1) * amplitude * 0.3).toFixed(1)}`
  }
  return `${path}V${height}Z`
}

/** Bord de neige déposé sur le bas de la photographie (repère 1000 × 60). */
export function SnowEdge({ sparkle = true }: { sparkle?: boolean }) {
  return <g>
    <path d={hills(60, 40, 22, 3)} fill="#dcecf5" />
    <path d={hills(60, 46, 18, 7)} fill="#f7fbfe" />
    <path d={hills(60, 46, 18, 7).replace(/V60Z$/, '').replace(/^M0 60V/, 'M0 ')} fill="none" stroke="#b9d3e4" strokeWidth={1.2} />
    {sparkle && Array.from({ length: 14 }, (_, index) => <circle key={index} cx={30 + index * 70 + seeded(index, 2) * 30}
      cy={50 + seeded(index, 4) * 7} r={1.3} fill="#fff" />)}
  </g>
}

/** Herbe de printemps semée de petites fleurs (repère 1000 × 60). */
export function GrassEdge({ flowers = ['#fff6d8', '#f7c6d9', '#f7d046', '#c9b6ec'] }: { flowers?: readonly string[] }) {
  let blades = 'M0 60'
  for (let x = 0; x <= 1000; x += 9) {
    const tip = 22 + seeded(x, 5) * 20
    blades += `L${x + 3} ${tip.toFixed(1)}L${x + 6} ${(44 + seeded(x, 6) * 6).toFixed(1)}`
  }
  blades += 'L1000 60Z'
  return <g>
    <path d={hills(60, 46, 10, 11)} fill="#5f9a45" />
    <path d={blades} fill="#77b257" />
    <path d={hills(60, 54, 6, 13)} fill="#4f8a3b" />
    {Array.from({ length: 16 }, (_, index) => <Flower key={index} x={25 + index * 63 + seeded(index, 8) * 25} y={38 + seeded(index, 9) * 12}
      s={0.62 + seeded(index, 10) * 0.25} color={flowers[index % flowers.length]} heart={index % 2 ? '#f2b441' : '#e9781f'} r={index * 23} />)}
  </g>
}

/** Feuilles mortes accumulées sur le bas de la photographie (repère 1000 × 60). */
export function LeafEdge() {
  const colors = ['#d9622b', '#e8a33d', '#b8372a', '#c9502a', '#a9692e']
  return <g>
    {Array.from({ length: 64 }, (_, index) => {
      const x = (index * 1000) / 64 + seeded(index, 1) * 16
      const y = 44 + seeded(index, 2) * 16
      const color = colors[index % colors.length]
      return index % 3 === 0
        ? <OakLeaf key={index} x={x} y={y} s={1.05 + seeded(index, 3) * 0.35} r={seeded(index, 4) * 360} color={color} />
        : <MapleLeaf key={index} x={x} y={y} s={1 + seeded(index, 3) * 0.4} r={seeded(index, 4) * 360} color={color} />
    })}
  </g>
}

/** Givre et stalactites accrochés au bord supérieur (repère 1000 × 50). */
export function IcicleEdge() {
  let frost = 'M0 0H1000V5'
  for (let x = 1000; x > 0; x -= 20) frost += `Q${x - 10} ${(9 + seeded(x, 3) * 6).toFixed(1)} ${x - 20} ${(4 + seeded(x, 4) * 3).toFixed(1)}`
  return <g>
    <path d={`${frost}Z`} fill="#f2f9fd" stroke="#b7d4e6" strokeWidth={0.9} />
    {Array.from({ length: 34 }, (_, index) => <Icicle key={index} x={12 + index * 29.5 + seeded(index, 6) * 8} y={4}
      length={10 + seeded(index, 7) * (index % 4 ? 18 : 34)} s={1.05} />)}
  </g>
}

/** Branches de sapin partant de l'angle supérieur gauche, boules suspendues (repère 190 × 110). */
export function FirCorner({ baubles = [red, gold, '#2b5fb0'] }: { baubles?: readonly string[] }) {
  return <g>
    <FirBranch x={-6} y={-2} length={196} r={4} />
    <FirBranch x={-4} y={-6} length={150} r={21} />
    <FirBranch x={-8} y={-4} length={98} r={50} />
    <FirBranch x={-6} y={-6} length={84} r={78} />
    <path d="M58 9V36M104 15V58M30 30V70" stroke="#a87d1f" strokeWidth={0.9} />
    <Bauble x={58} y={32} s={1.25} color={baubles[0]} />
    <Bauble x={104} y={54} s={1.05} color={baubles[1]} />
    <Bauble x={30} y={66} s={0.95} color={baubles[2]} />
    <Holly x={14} y={13} s={1.15} r={18} />
  </g>
}

/** Toile d'araignée tendue dans l'angle supérieur gauche, araignée au bout de son fil (repère 130 × 130). */
export function WebCorner({ size = 124, spider = true }: { size?: number; spider?: boolean }) {
  return <g>
    <g transform="translate(-1 -1)"><Web size={size} /></g>
    {spider && <g>
      <path d={`M${size * 0.58} ${size * 0.25}V${size * 0.72}`} stroke="var(--deco-web)" strokeWidth={0.8} />
      <g transform={`translate(${size * 0.58} ${size * 0.78})`} className="deco-swing">
        <path d="M-7-5-3-2m-4 6 4-3m10-6-4 3m4 6-4-3M-8 0h5m6 0h5" stroke="#2f2238" strokeWidth={1} fill="none" strokeLinecap="round" />
        <ellipse rx={3.6} ry={4.4} fill="#2f2238" /><circle cy={-4.6} r={2.4} fill="#2f2238" />
        <circle cx={-0.9} cy={-5} r={0.55} fill="#fff" /><circle cx={0.9} cy={-5} r={0.55} fill="#fff" />
      </g>
    </g>}
  </g>
}

/** Rameau fleuri suivant le bord supérieur depuis l'angle gauche (repère 220 × 90). */
export function BlossomCorner() {
  return <g>
    <BlossomBranch x={-4} y={10} length={210} r={-2} s={1} />
    <BlossomBranch x={-4} y={4} length={120} r={38} s={0.85} />
    <Butterfly x={176} y={56} s={0.95} r={14} color="#edac99" accent="#9a76c4" />
  </g>
}

/** Branche automnale suivant le bord supérieur (repère 220 × 90). */
export function AutumnCorner() {
  return <g>
    <AutumnBranch x={-4} y={16} length={210} r={-3} />
    <AutumnBranch x={-6} y={6} length={110} r={44} s={0.85} />
    <Acorn x={150} y={38} s={1.1} r={-10} /><Acorn x={162} y={44} s={0.95} r={14} />
  </g>
}

/** Rameau nu couvert de givre : bois sombre, dépôt blanc sur le dessus, cristaux (origine à gauche). */
function FrostTwig({ x = 0, y = 0, r = 0, length = 200 }: { x?: number; y?: number; r?: number; length?: number }) {
  const main = `M0 0C${length * 0.3} 4 ${length * 0.62} 2 ${length} 12`
  const twigs = [0.22, 0.42, 0.6, 0.78].map((position, index) => {
    const start = position * length
    const lift = index % 2 ? 16 : -14
    return `M${start} ${2 + position * 6}q${length * 0.08} ${lift * 0.4} ${length * 0.14} ${lift}`
  }).join('')
  return <g transform={`translate(${x} ${y}) rotate(${r})`} fill="none" strokeLinecap="round">
    <path d={main + twigs} stroke="#5e4c45" strokeWidth={3.2} />
    <path d={main + twigs} stroke="#f6fbff" strokeWidth={1.7} transform="translate(0 -1.1)" />
    {[0.15, 0.33, 0.5, 0.69, 0.86].map((position, index) => <Icicle key={position} x={position * length} y={3 + position * 8} length={6 + (index % 3) * 4} />)}
    {[0.27, 0.55, 0.9].map((position, index) => <Snowflake key={position} x={position * length} y={-10 + index * 4} s={0.42} r={index * 20} color="#cfe6f5" />)}
  </g>
}

/** Branches givrées suivant le bord supérieur depuis l'angle gauche (repère 220 × 90). */
export function FrostCorner() {
  return <g>
    <FrostTwig x={-4} y={10} length={214} r={-2} />
    <FrostTwig x={-4} y={4} length={110} r={40} />
  </g>
}

/** Rosier grimpant qui épouse l'angle supérieur gauche (repère 190 × 150). */
export function RoseCorner() {
  return <g>
    <path d="M-4 10C40 2 90 8 186 2M10-4C4 40 8 90 0 146" fill="none" stroke="#3f6b34" strokeWidth={2.4} strokeLinecap="round" />
    {[[36, 6, 20], [78, 8, -15], [120, 4, 30], [160, 3, -25], [8, 40, 70], [6, 80, 110], [4, 118, 80]].map(([x, y, r], index) =>
      <path key={index} transform={`translate(${x} ${y}) rotate(${r})`} d="M0 0C5-6 12-6 15-2C10 2 5 3 0 0Z" fill={index % 2 ? '#5e8f45' : '#4f7a3a'} />)}
    <g transform="translate(26 18) scale(1.45)"><Rose r={-20} /></g>
    <g transform="translate(88 14) scale(1.05)"><Rose r={25} /></g>
    <g transform="translate(14 74) scale(1.1)"><Rose r={-60} /></g>
    <g transform="translate(140 8) scale(.8)"><Rose r={10} /></g>
  </g>
}

/** Petit tas de châtaignes et glands posé dans l'angle inférieur (repère 120 × 60). */
export function NutsCorner() {
  return <g>
    <Chestnut x={28} y={44} s={1.45} r={-12} /><Chestnut x={56} y={48} s={1.25} r={16} />
    <Acorn x={84} y={46} s={1.2} r={30} /><OakLeaf x={100} y={52} s={1.2} r={-70} color="#c9502a" />
  </g>
}

/** Image locale insérée dans une pièce SVG, sans déformation. */
export function Picture({ href, x = 0, y = 0, width, height, transform }: { href: string; x?: number; y?: number; width: number; height: number; transform?: string }) {
  return <image href={href} x={x} y={y} width={width} height={height} preserveAspectRatio="xMidYMid meet" transform={transform} />
}

/** Mandarine de la Saint-Nicolas, avec sa feuille. */
export function Mandarin({ x = 0, y = 0, s = 1, r = 0 }: { x?: number; y?: number; s?: number; r?: number }) {
  return <g transform={`translate(${x} ${y}) rotate(${r}) scale(${s})`}>
    <ellipse rx={10} ry={9} fill="#f08a24" stroke="#b5561a" strokeWidth={0.9} />
    <ellipse cx={-3.5} cy={-3} rx={3} ry={2.2} fill="#ffc27a" opacity={0.7} />
    <path d="M0-8.6q1-3 3-3.6" stroke="#6b4a2a" strokeWidth={1.1} fill="none" strokeLinecap="round" />
    <path d="M2-11q7-5 11 0-6 3-11 0Z" fill="#4f8a3b" stroke="#35652a" strokeWidth={0.6} />
  </g>
}

/**
 * Serpentin de fête suspendu par le haut : ruban ondulé dont la largeur apparente varie
 * comme s'il vrillait (repère vertical, origine en haut).
 */
export function Serpentine({ x = 0, color, length = 120, phase = 0 }: { x?: number; color: string; length?: number; phase?: number }) {
  let path = `M${x} -2`
  for (let index = 0, y = -2; y < length; index++, y += 16) {
    const side = (index + phase) % 2 ? -1 : 1
    path += `C${x + side * 13} ${y + 3} ${x + side * 13} ${y + 13} ${x} ${y + 16}`
  }
  return <g fill="none" strokeLinecap="round">
    <path d={path} stroke="#00000030" strokeWidth={4.6} />
    <path d={path} stroke={color} strokeWidth={3.2} />
    <path d={path} stroke="#ffffff80" strokeWidth={0.9} strokeDasharray="5 11" />
  </g>
}

/** Bord de crêpe légèrement ondulé, ellipse de demi-axes rx × ry. */
function crepeOutline(rx: number, ry: number, seed: number) {
  const points = Array.from({ length: 24 }, (_, index) => {
    const angle = (index / 24) * Math.PI * 2
    const wobble = 1 + (seeded(index, seed) - 0.5) * 0.07
    return `${(Math.cos(angle) * rx * wobble).toFixed(1)} ${(Math.sin(angle) * ry * wobble).toFixed(1)}`
  })
  return `M${points.join('L')}Z`
}

/** Crêpe fine posée à plat, vue de biais : pâte dorée, bord ondulé, marques de cuisson en dentelle. */
export function FlatCrepe({ x = 0, y = 0, s = 1, r = 0, seed = 1, edge = 1.4, className }: { x?: number; y?: number; s?: number; r?: number; seed?: number; edge?: number; className?: string }) {
  return <g transform={`translate(${x} ${y}) rotate(${r}) scale(${s})`}>
    <g className={className}>
      <path d={crepeOutline(30, 8, seed)} fill="#e7b25f" stroke="#a8692c" strokeWidth={0.8} transform={`translate(0 ${edge})`} />
      <path d={crepeOutline(30, 8, seed)} fill="#f4cf7e" stroke="#c48a3e" strokeWidth={0.7} />
      {Array.from({ length: 13 }, (_, index) => <ellipse key={index} cx={(seeded(index, seed + 2) - 0.5) * 46} cy={(seeded(index, seed + 3) - 0.5) * 9}
        rx={1.4 + seeded(index, seed + 4) * 2.4} ry={0.7 + seeded(index, seed + 5) * 0.9} fill="#b8762f" opacity={0.5} />)}
      <path d={crepeOutline(25, 6, seed + 1)} fill="none" stroke="#fbe3a6" strokeWidth={0.8} opacity={0.8} />
    </g>
  </g>
}

/** Pile de crêpes fines, la dernière pliée en quatre, sucre glace. */
export function CrepeStack({ x = 0, y = 0, s = 1 }: { x?: number; y?: number; s?: number }) {
  return <g transform={`translate(${x} ${y}) scale(${s})`}>
    {/* Pâte très fine : chaque crêpe ne montre qu'un liseré doré, décalé d'un pixel de la précédente. */}
    {Array.from({ length: 9 }, (_, index) => <FlatCrepe key={index} y={-index * 1.35} s={0.8} seed={index + 3} edge={0.55} />)}
    <FoldedCrepe x={-2} y={-19} s={1.3} r={-12} />
    {Array.from({ length: 9 }, (_, index) => <circle key={index} cx={-14 + seeded(index, 9) * 24} cy={-26 + seeded(index, 10) * 12} r={0.7} fill="#fffdf6" />)}
  </g>
}

/** Poêle à crêpes (manche vers la gauche) et crêpe qui saute ; la marge haute du repère accueille le saut. */
export function FlippingPan({ x = 0, y = 0 }: { x?: number; y?: number }) {
  return <g transform={`translate(${x} ${y})`}>
    <path d="M-38-1-88 10q-4 1-3 5l3 1 52-9Z" fill="#8a5a33" stroke="#5a3a20" strokeWidth={1} strokeLinejoin="round" />
    <path d="M-84 11-60 6" stroke="#b47f4d" strokeWidth={1.2} strokeLinecap="round" />
    <rect x={-44} y={-4} width={9} height={7} rx={1.5} fill="#6c7378" transform="rotate(-11 -40 0)" />
    <path d="M-40 0Q-38 14 0 15Q38 14 40 0Z" fill="#2c3033" />
    <ellipse rx={40} ry={9.5} fill="#3e4549" stroke="#22272a" strokeWidth={1.2} />
    <ellipse cy={0.8} rx={34} ry={7} fill="#262b2e" />
    {/* La crêpe saute, se retourne et retombe dans la poêle (classe deco-flip). */}
    <FlatCrepe y={-1} s={0.95} seed={5} edge={0.6} className="deco-flip" />
  </g>
}


/**
 * Drapeau français hissé sur une hampe collée au bord gauche (repère 120 × 110) : bleu côté
 * hampe, blanc, rouge flottant. Illustration « France Flag In The Wind », GDJ, domaine public :
 * https://openclipart.org/detail/314183/france-flag-in-the-wind
 */
export function FlagPole() {
  return <g>
    <path d="M7 6V112" stroke="#7d6a52" strokeWidth={3.2} strokeLinecap="round" />
    <path d="M6.2 8V112" stroke="#b49a76" strokeWidth={1} />
    <circle cx={7} cy={5} r={3.6} fill="#d4a93c" stroke="#a87d1f" strokeWidth={0.8} />
    <Picture href={frenchFlag} x={8} y={7} width={106} height={66} />
  </g>
}

/** Bouquet de bleuets noué d'un ruban tricolore (repère 120 × 120, tiges réunies en bas). */
export function MemorialBouquet() {
  const base = [58, 112]
  const stems: [angle: number, length: number, size: number][] = [[-34, 70, 1.15], [-14, 92, 1.35], [6, 98, 1.3], [24, 80, 1.2], [40, 60, 1.05]]
  return <g>
    {stems.map(([angle, length, size], index) => {
      const radians = (angle * Math.PI) / 180
      return <Cornflower key={index} x={base[0] + Math.sin(radians) * length} y={base[1] - Math.cos(radians) * length}
        s={size} r={angle} stem={length / size - 2} />
    })}
    <g transform="translate(58 92)" strokeLinecap="round" fill="none">
      <path d="M-2 0Q-12 10-20 24" stroke="#1f4fa8" strokeWidth={3} />
      <path d="M1 1Q-8 11-15 26" stroke="#f4f4f1" strokeWidth={3} />
      <path d="M4 2Q-4 12-10 28" stroke="#d62839" strokeWidth={3} />
      <path d="M2 0Q10 12 20 22" stroke="#1f4fa8" strokeWidth={3} />
      <path d="M-1 2Q6 14 14 26" stroke="#f4f4f1" strokeWidth={3} />
      <path d="M-4 3Q2 16 8 28" stroke="#d62839" strokeWidth={3} />
      <path d="M-11-3H11M-11 0H11M-11 3H11" stroke="#7f8896" strokeWidth={0.5} opacity={0.6} />
      <path d="M-11-3H11" stroke="#1f4fa8" strokeWidth={3} /><path d="M-11 0H11" stroke="#f4f4f1" strokeWidth={3} /><path d="M-11 3H11" stroke="#d62839" strokeWidth={3} />
    </g>
  </g>
}

/**
 * Frise légère du pied de page, sans illustration figurative : points et petites étincelles à
 * quatre branches, aux couleurs du thème. Variante « petal » ou « leaf » pour un feuillage stylisé.
 */
export function lightFrieze(colors: readonly string[], spacing = 44, accent: 'sparkle' | 'petal' | 'leaf' | 'flake' = 'sparkle') {
  return {
    spacing,
    sag: 0,
    item: (index: number) => {
      const color = colors[index % colors.length]
      if (index % 3 !== 1) return <circle r={index % 2 ? 1.6 : 2.2} fill={color} opacity={0.85} />
      if (accent === 'petal') return <path d="M0-4C3-3 3 2 0 4-3 2-3-3 0-4Z" fill={color} transform={`rotate(${index * 37})`} />
      if (accent === 'leaf') return <path d="M-4 2C-3-3 2-4 4-2 3 2-1 4-4 2Z" fill={color} transform={`rotate(${index * 29})`} />
      if (accent === 'flake') return <path d="M0-4V4M-3.5-2 3.5 2M-3.5 2 3.5-2" stroke={color} strokeWidth={1} strokeLinecap="round" />
      return <path d="M0-4 1-1 4 0 1 1 0 4-1 1-4 0-1-1Z" fill={color} />
    },
  }
}

/**
 * Tige ou ruban vertical d'un motif latéral (repère de largeur 120, hauteur `tile`), raccordé
 * sans cassure d'une répétition à la suivante : mêmes point et tangente en haut et en bas.
 */
export function Vine({ tile, x = 14, color, width = 2, dash }: { tile: number; x?: number; color: string; width?: number; dash?: string }) {
  const d = `M${x} 0C${x + 16} ${tile * 0.15} ${x + 16} ${tile * 0.35} ${x} ${tile * 0.5}C${x - 16} ${tile * 0.65} ${x - 16} ${tile * 0.85} ${x} ${tile}`
  return <path d={d} fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeDasharray={dash} />
}
