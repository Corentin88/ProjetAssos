/**
 * Illustrations vectorielles originales des décorations, dessinées pour ProjetAssos.
 * Chaque primitive est centrée sur son point d'accroche ; les compositions (« kits ») les
 * assemblent par thème. Les classes deco-* ne s'animent que sous un conteneur .deco-animate.
 */

const at = (x: number, y: number, s = 1, r = 0) => `translate(${x} ${y}) rotate(${r}) scale(${s})`
type P = { x?: number; y?: number; s?: number; r?: number }
type Colored = P & { color?: string }

export const gold = '#d4a93c'
export const goldDark = '#a87d1f'
export const blue = '#1f4fa8'
export const red = '#d62839'

function starPath(radius: number, inner = radius * 0.45, points = 5) {
  return Array.from({ length: points * 2 }, (_, index) => {
    const angle = (Math.PI * index) / points - Math.PI / 2
    const length = index % 2 ? inner : radius
    return `${index ? 'L' : 'M'}${(Math.cos(angle) * length).toFixed(2)} ${(Math.sin(angle) * length).toFixed(2)}`
  }).join(' ') + 'Z'
}

export function Star({ x = 0, y = 0, s = 1, r = 0, color = gold, className }: Colored & { className?: string }) {
  return <g transform={at(x, y, s, r)}><path className={className} d={starPath(10)} fill={color} stroke={goldDark} strokeWidth={0.6} strokeLinejoin="round" /></g>
}

export function Heart({ x = 0, y = 0, s = 1, r = 0, color = red }: Colored) {
  return <g transform={at(x, y, s, r)}>
    <path d="M0 -3 C0 -9 -10 -11 -10 -2 C-10 4 -3 8 0 11 C3 8 10 4 10 -2 C10 -11 0 -9 0 -3Z" fill={color} />
    <path d="M-6.5 -5 C-5 -7 -3 -6.8 -2.4 -5.4" stroke="#fff" strokeOpacity={0.6} strokeWidth={1.2} fill="none" strokeLinecap="round" />
  </g>
}

type Point = readonly [x: number, y: number]

/** Trois ramifications répétées autour du même axe pour conserver la symétrie du cristal. */
const snowBranches: readonly (readonly (readonly Point[])[])[] = [
  [
    [[0, 0], [0, -11.8]], [[-3.05, -8.2], [0, -5.7], [3.05, -8.2]],
    [[-1.75, -4.8], [0, -3.1], [1.75, -4.8]],
  ],
  [
    [[0, 0], [0, -7.3], [-1.6, -9.1], [0, -11.8], [1.6, -9.1], [0, -7.3]],
    [[-2.55, -6.5], [0, -4.1], [2.55, -6.5]],
  ],
  [
    [[0, 0], [0, -11.8]], [[-3.6, -8.5], [-2.04, -8.2], [0, -5.5], [2.04, -8.2], [3.6, -8.5]],
    [[-2.3, -4.7], [0, -2.95], [2.3, -4.7]],
  ],
]

const snowPaths = snowBranches.map(branch => Array.from({ length: 6 }, (_, index) => {
  const angle = index * Math.PI / 3
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  return branch.map(segment => segment.map(([x, y], point) =>
    `${point ? 'L' : 'M'}${(x * cos - y * sin).toFixed(2)} ${(x * sin + y * cos).toFixed(2)}`,
  ).join('')).join('')
}).join(''))

export function Snowflake({ x = 0, y = 0, s = 1, r = 0, color = 'var(--deco-snow)', variant = 0, frosted = false }: Colored & {
  variant?: number
  frosted?: boolean
}) {
  const path = snowPaths[variant % snowPaths.length]
  return <g transform={at(x, y, s, r)} strokeLinecap="round" strokeLinejoin="round" fill="none">
    <path d={path} stroke={color} strokeWidth={frosted ? 1.35 : 1.1} />
    {frosted && <path d={path} stroke="var(--deco-snow-core)" strokeWidth={0.52} />}
  </g>
}

export function CandyCane({ x = 0, y = 0, s = 1, r = 0 }: P) {
  const path = 'M-2 10V-4a5 5 0 0 1 10 0v2'
  return <g transform={at(x, y, s, r)} fill="none">
    <path d={path} stroke="#8f3442" strokeWidth="5.6" strokeLinecap="round" />
    <path d={path} stroke="#fff5ed" strokeWidth="4.25" strokeLinecap="round" />
    <path d={path} stroke="#d64f55" strokeWidth="4.25" strokeDasharray="2.4 3.65" />
  </g>
}

export function FirTree({ x = 0, y = 0, s = 1, r = 0 }: P) {
  return <g transform={at(x, y, s, r)}>
    <path d="M-1.5 6h3v5h-3z" fill="#98724c" />
    <path d="M0-12l5.5 7H3.2L7.8 1H5l5 6h-20l5-6h-2.8l4.6-6h-2.3z" fill="#286b59" stroke="#16483c" strokeWidth=".7" strokeLinejoin="round" />
    <path d="M0-10l3 4H.8M-5 5h4m-2-5h3" stroke="#e1f4ec" fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </g>
}

/** Boule de Noël suspendue par le haut. */
export function Bauble({ x = 0, y = 0, s = 1, r = 0, color = red }: Colored) {
  return <g transform={at(x, y, s, r)}>
    <path d="M0 0V4" stroke={goldDark} strokeWidth={0.9} />
    <rect x={-2.3} y={3.3} width={4.6} height={3.2} rx={0.8} fill={gold} />
    <circle cy={13} r={7.5} fill={color} />
    <path d="M-7 11.5 Q0 15 7 11.5" stroke="#fff" strokeOpacity={0.45} strokeWidth={1.1} fill="none" />
    <ellipse cx={-2.8} cy={9.8} rx={1.8} ry={2.7} fill="#fff" opacity={0.55} />
  </g>
}

/** Ampoule de guirlande lumineuse : le halo seul scintille, lentement. */
export function Bulb({ x = 0, y = 0, s = 1, color = '#f4c430', delay = 0 }: Colored & { delay?: number }) {
  return <g transform={at(x, y, s)}>
    <circle className="deco-twinkle" style={{ animationDelay: `${delay}s` }} cy={8} r={9} fill={color} fillOpacity={0.33} />
    <rect x={-1.8} y={0} width={3.6} height={3.4} rx={0.6} fill="#2f4a3a" />
    <path d="M0 3 C3.4 3 4 6.5 3.2 9 C2.6 11 1.4 12.5 0 12.5 C-1.4 12.5 -2.6 11 -3.2 9 C-4 6.5 -3.4 3 0 3Z" fill={color} />
    <ellipse cx={-1.2} cy={6.5} rx={0.8} ry={1.6} fill="#fff" opacity={0.7} />
  </g>
}

export function Pennant({ x = 0, y = 0, s = 1, color = blue, swing = true }: Colored & { swing?: boolean }) {
  return <g transform={at(x, y, s)}>
    <path className={swing ? 'deco-swing' : undefined} d="M-8 0H8L0 15Z" fill={color} stroke="#00000022" strokeWidth={0.5} strokeLinejoin="round" />
  </g>
}

export function MapleLeaf({ x = 0, y = 0, s = 1, r = 0, color = '#d9622b' }: Colored) {
  return <g transform={at(x, y, s, r)}>
    <path d="M0 -11L2 -5L7 -8L5.5 -2L10.5 -1L6.2 3L7.6 7.2L2 5.6L0.9 11.5H-0.9L-2 5.6L-7.6 7.2L-6.2 3L-10.5 -1L-5.5 -2L-7 -8L-2 -5Z"
      fill={color} stroke="#00000026" strokeWidth={0.5} strokeLinejoin="round" />
    <path d="M0 11.5V-6M0 2L5 -1M0 2L-5 -1" stroke="#00000033" strokeWidth={0.7} fill="none" />
  </g>
}

export function Petal({ x = 0, y = 0, s = 1, r = 0, color = '#f6b3c6' }: Colored) {
  return <path transform={at(x, y, s, r)} d="M0 -8 C6 -6 6 4 0 8 C-6 4 -6 -6 0 -8Z" fill={color} stroke="#00000014" strokeWidth={0.5} />
}

export function Flower({ x = 0, y = 0, s = 1, r = 0, color = '#f7b6c8', heart = '#f2c14e', petals = 5 }: Colored & { heart?: string; petals?: number }) {
  return <g transform={at(x, y, s, r)}>
    {Array.from({ length: petals }, (_, index) => <ellipse key={index} cy={-5.2} rx={3.3} ry={5.4} fill={color}
      stroke="#00000014" strokeWidth={0.4} transform={`rotate(${(360 / petals) * index})`} />)}
    <circle r={2.8} fill={heart} />
  </g>
}

export function Egg({ x = 0, y = 0, s = 1, r = 0, color = '#8fc6e8', accent = '#fff', dots = '#f28fad' }: Colored & { accent?: string; dots?: string }) {
  return <g transform={at(x, y, s, r)}>
    <path d="M0 -11 C6.5 -11 8.5 2 8.5 5 C8.5 10.5 4.5 13.5 0 13.5 C-4.5 13.5 -8.5 10.5 -8.5 5 C-8.5 2 -6.5 -11 0 -11Z" fill={color} />
    <path d="M-8.4 2.5L-5.6 0L-2.8 2.5L0 0L2.8 2.5L5.6 0L8.4 2.5" stroke={accent} strokeWidth={1.4} fill="none" strokeLinejoin="round" />
    <circle cx={-3.5} cy={-4} r={1.2} fill={dots} /><circle cx={2.8} cy={-5.5} r={1.2} fill={dots} />
    <circle cx={-3} cy={8} r={1.2} fill={dots} /><circle cx={3.6} cy={7.5} r={1.2} fill={dots} />
    <ellipse cx={-3.6} cy={-7} rx={1.3} ry={2.2} fill="#fff" opacity={0.45} />
  </g>
}

export function Pumpkin({ x = 0, y = 0, s = 1, r = 0 }: P) {
  return <g transform={at(x, y, s, r)}>
    <path d="M0 -10 C-1 -14 1 -16 3 -16" stroke="#5c7a2e" strokeWidth={2.4} fill="none" strokeLinecap="round" />
    <path d="M1.5 -11 C5 -15 10 -14 11 -11 C7 -12 4 -10 1.5 -11Z" fill="#6f9a3a" />
    <ellipse cx={-6} cy={0} rx={7} ry={9.5} fill="#e9781f" />
    <ellipse cx={6} cy={0} rx={7} ry={9.5} fill="#e9781f" />
    <ellipse cy={0} rx={6.5} ry={10} fill="#f38b2d" />
    <path d="M-6 -9 C-9 -4 -9 4 -6 9M6 -9 C9 -4 9 4 6 9M0 -10V10" stroke="#c45e12" strokeWidth={0.9} fill="none" />
  </g>
}

export function Bat({ x = 0, y = 0, s = 1, r = 0, className }: P & { className?: string }) {
  return <g transform={at(x, y, s, r)}>
    <g className={className}>
      <path d="M0 -3 C2 -7 7 -7 9 -4 C11 -7 15 -6 17 -2 C14 -3 12 -1 11 1.5 C9 -0.5 6 0.5 4 2.5 C3 1 1.5 1 0 2 C-1.5 1 -3 1 -4 2.5 C-6 0.5 -9 -0.5 -11 1.5 C-12 -1 -14 -3 -17 -2 C-15 -6 -11 -7 -9 -4 C-7 -7 -2 -7 0 -3Z" fill="#3d2b52" />
      <path d="M-2.2 -4.5L-1.6 -7.5L-0.6 -5M2.2 -4.5L1.6 -7.5L0.6 -5" fill="#3d2b52" stroke="#3d2b52" strokeWidth={0.6} />
      <circle cx={-1} cy={-3.2} r={0.6} fill="#fff" /><circle cx={1} cy={-3.2} r={0.6} fill="#fff" />
    </g>
  </g>
}

export function Cocarde({ x = 0, y = 0, s = 1 }: P) {
  return <g transform={at(x, y, s)}>
    <path d="M-4 8L-8 20L-3 17L0 21L1 9Z" fill={red} /><path d="M4 8L8 20L3 17L0 21L-1 9Z" fill={blue} />
    <circle r={11} fill={red} /><circle r={7.5} fill="#fff" /><circle r={4} fill={blue} />
    {Array.from({ length: 16 }, (_, index) => <path key={index} d="M0 -11V-8" stroke="#00000022" strokeWidth={0.6} transform={`rotate(${index * 22.5})`} />)}
  </g>
}

/** Ruban tricolore ondulé, de gauche à droite sur la longueur donnée. */
export function TricolorRibbon({ x = 0, y = 0, s = 1, r = 0, length = 120 }: P & { length?: number }) {
  const wave = (offset: number) => `M0 ${offset} C${length * 0.25} ${offset - 8} ${length * 0.5} ${offset + 8} ${length * 0.75} ${offset} S${length} ${offset - 6} ${length} ${offset - 2}`
  return <g transform={at(x, y, s, r)} fill="none" strokeWidth={3.4} strokeLinecap="round">
    <path d={wave(0)} stroke={blue} /><path d={wave(3.4)} stroke="#f4f4f4" /><path d={wave(6.8)} stroke={red} />
  </g>
}

export function Cornflower({ x = 0, y = 0, s = 1, r = 0, stem = 0 }: P & { stem?: number }) {
  return <g transform={at(x, y, s, r)}>
    {stem > 0 && <>
      <path d={`M0 4 C1 ${stem * 0.4} -1 ${stem * 0.7} 0 ${stem}`} stroke="#72916b" strokeWidth="1.25" fill="none" />
      <path d={`M0 ${stem * .64}q-6-4-10-10 6 1 10 5m0-4q4-7 8-7-2 5-8 9`} fill="#779871" />
      <path d="M-3.1 3Q-2 7 0 7Q3 6 3.1 3Z" fill="#6d8569" />
    </>}
    {Array.from({ length: 10 }, (_, index) => <g key={index} transform={`rotate(${index * 36}) scale(1 ${index % 2 ? .92 : 1})`}>
      <path d="M-.7-2.1Q-1.6-4.8-3.6-9.1l1.5.8.15-2.56L-.5-9.5l.8-2.4L1-9.6l1.6-1.03-.35 2.46L4-8.5Q2.26-6.12.8-2Z"
        fill={index % 2 ? '#6988d9' : '#4968bd'} />
      <path d="M-.3-3.7q-.2-3.5.6-5.3m.7 4.5q.7-2.6 1.5-3.4" fill="none" stroke="#92a9ea" strokeWidth=".42" strokeLinecap="round" />
    </g>)}
    <circle r="3.3" fill="#3c3a78" /><path d="M-2.4 0l1.1-.7.1-1.1L0-1.4l1.3-.5.1 1L2.5 0 1.4.7.9 1.9-.3 1.4l-1.15.3-.24-1.1Z" fill="#9b94c7" />
  </g>
}

/** Crêpe fine, vue de biais lorsqu'elle décolle de la poêle. */
export function Crepe({ x = 0, y = 0, s = 1, r = 0, className }: P & { className?: string }) {
  return <g transform={at(x, y, s, r)}>
    <g className={className}>
      <ellipse rx={13} ry={6} fill="#f1c66e" stroke="#d29a3d" strokeWidth={0.8} />
      {[[-6, -1, 1.6], [-1, 2, 1.2], [4, -2, 1.5], [7, 1.5, 1], [-3, -3, 0.9], [1, 0, 0.8]].map(([cx, cy, size]) =>
        <ellipse key={`${cx}${cy}`} cx={cx} cy={cy} rx={size * 1.4} ry={size} fill="#c98a3c" opacity={0.75} />)}
    </g>
  </g>
}

export function Pan({ x = 0, y = 0, s = 1, r = 0 }: P) {
  return <g transform={at(x, y, s, r)}>
    <rect x={15} y={-2.2} width={20} height={4.4} rx={2} fill="#6b4a2f" />
    <ellipse cy={1.5} rx={16} ry={7.5} fill="#2b3134" />
    <ellipse rx={14.5} ry={6.3} fill="#454d52" />
  </g>
}

export function Mitre({ x = 0, y = 0, s = 1, r = 0 }: P) {
  return <g transform={at(x, y, s, r)}>
    <path d="M-6 12L-8 22L-4 21M6 12L8 22L4 21" stroke={gold} strokeWidth={2.4} fill="none" strokeLinejoin="round" />
    <path d="M-10 13L-10 -1C-10 -9 -3 -15 0 -20C3 -15 10 -9 10 -1L10 13Z" fill="#b5122b" stroke={gold} strokeWidth={1.6} strokeLinejoin="round" />
    <path d="M-10 9H10" stroke={gold} strokeWidth={2.4} />
    <path d="M0 -14V7M-4 -6H4" stroke={gold} strokeWidth={2} strokeLinecap="round" />
  </g>
}

export function Crosier({ x = 0, y = 0, s = 1, r = 0 }: P) {
  return <g transform={at(x, y, s, r)} fill="none" strokeLinecap="round">
    <path d="M0 48V-6" stroke={goldDark} strokeWidth={4} />
    <path d="M0 48V-6" stroke={gold} strokeWidth={2.2} />
    <path d="M0 -6C0 -20 16 -22 17 -11C18 -3 8 -2 7 -8C6.5 -11 9.5 -12.5 11 -10.5" stroke={gold} strokeWidth={3.2} />
    <circle cy={6} r={3} fill={gold} stroke={goldDark} strokeWidth={0.8} />
  </g>
}

/** Pain d'épices en forme de cœur, glaçage blanc et ruban. */
export function Gingerbread({ x = 0, y = 0, s = 1, r = 0 }: P) {
  return <g transform={at(x, y, s, r)}>
    <path d="M0 -3 C0 -10 -12 -12 -12 -2 C-12 5 -4 9 0 13 C4 9 12 5 12 -2 C12 -12 0 -10 0 -3Z" fill="#a8602a" />
    <path d="M0 0.5 C0 -5 -8.5 -7 -8.5 -1.5 C-8.5 3.5 -3 6.5 0 9.5 C3 6.5 8.5 3.5 8.5 -1.5 C8.5 -7 0 -5 0 0.5Z"
      fill="none" stroke="#fff6e3" strokeWidth={1} strokeDasharray="2 1.4" />
    <circle cx={-3} cy={0} r={1.1} fill="#fff6e3" /><circle cx={3} cy={0} r={1.1} fill="#fff6e3" />
    <path d="M-3 -9 C-1 -6 1 -6 3 -9" stroke={red} strokeWidth={1.6} fill="none" />
  </g>
}

export function Rose({ x = 0, y = 0, s = 1, r = 0 }: P) {
  return <g transform={at(x, y, s, r)}>
    <path d="M0 8 C1 16 0 22 -1 28" stroke="#4f7a3a" strokeWidth={1.8} fill="none" />
    <path d="M0 16 C6 12 11 14 12 18 C7 19 3 18 0 16Z" fill="#5e8f45" />
    <path d="M-0.5 21 C-6 18 -10 20 -11 24 C-6 24 -3 23 -0.5 21Z" fill="#5e8f45" />
    <path d="M-10 0 C-11 -8 -4 -12 0 -11 C4 -12 11 -8 10 0 C9 7 3 10 0 10 C-3 10 -9 7 -10 0Z" fill="#b3122f" />
    <path d="M-6 -2 C-6 -8 0 -10 3 -7 C6 -4 4 2 0 2 C-3 2 -3 -2 0 -3" stroke="#7d0a1f" strokeWidth={1.2} fill="none" />
    <path d="M-10 0 C-6 4 -2 5 0 10M10 0 C6 4 2 5 0 10" stroke="#8d0d24" strokeWidth={0.9} fill="none" />
  </g>
}

export function Chick({ x = 0, y = 0, s = 1 }: P) {
  return <g transform={at(x, y, s)}>
    <circle cy={4} r={8} fill="#f8d33c" />
    <circle cx={-3} cy={-7} r={5.5} fill="#fbdc4f" />
    <path d="M-8.5 -7.5L-12 -6L-8.5 -4.6Z" fill="#ef8a22" />
    <circle cx={-4.4} cy={-8.5} r={0.9} fill="#3b2f1e" />
    <path d="M1 3 C5 1 8 3 7 7 C4 8 2 6 1 3Z" fill="#efc12a" />
    <path d="M-2 12V15M2 12V15" stroke="#ef8a22" strokeWidth={1.2} />
  </g>
}

export function Butterfly({ x = 0, y = 0, s = 1, r = 0, color = '#f0a35e', accent = '#7b5ea7' }: Colored & { accent?: string }) {
  return <g transform={at(x, y, s, r)}>
    <g className="deco-flutter">
      <ellipse cx={-6} cy={-4} rx={6} ry={7.5} fill={color} transform="rotate(-25 -6 -4)" />
      <ellipse cx={6} cy={-4} rx={6} ry={7.5} fill={color} transform="rotate(25 6 -4)" />
      <ellipse cx={-4.5} cy={6} rx={4} ry={5} fill={accent} transform="rotate(25 -4.5 6)" />
      <ellipse cx={4.5} cy={6} rx={4} ry={5} fill={accent} transform="rotate(-25 4.5 6)" />
      <circle cx={-6} cy={-5} r={1.6} fill="#fff" opacity={0.8} /><circle cx={6} cy={-5} r={1.6} fill="#fff" opacity={0.8} />
    </g>
    <ellipse rx={1.4} ry={9} fill="#3a2d26" />
    <path d="M0 -8 C-2 -12 -4 -13 -5 -13M0 -8 C2 -12 4 -13 5 -13" stroke="#3a2d26" strokeWidth={0.8} fill="none" />
  </g>
}

export function Sun({ x = 0, y = 0, s = 1 }: P) {
  return <g transform={at(x, y, s)}>
    <g className="deco-spin-slow">
      {Array.from({ length: 12 }, (_, index) => <path key={index} d="M-3 -13L0 -21L3 -13Z" fill="#f9c74f" transform={`rotate(${index * 30})`} />)}
    </g>
    <circle r={12} fill="#f6b628" />
    <circle r={12} fill="none" stroke="#f9d77e" strokeWidth={2} opacity={0.7} />
    <circle cx={-4} cy={-4} r={3.5} fill="#fff" opacity={0.35} />
  </g>
}

export function Sunflower({ x = 0, y = 0, s = 1, r = 0, stem = 0 }: P & { stem?: number }) {
  return <g transform={at(x, y, s, r)}>
    {stem > 0 && <>
      <path d={`M0 8V${stem}`} stroke="#4f7a2e" strokeWidth={3} />
      <path d={`M0 ${stem * 0.55} C8 ${stem * 0.4} 16 ${stem * 0.45} 18 ${stem * 0.55} C12 ${stem * 0.65} 5 ${stem * 0.62} 0 ${stem * 0.55}Z`} fill="#5d8f37" />
    </>}
    {Array.from({ length: 18 }, (_, index) => <ellipse key={index} cy={-13} rx={3.4} ry={7.5} fill={index % 2 ? '#f4c430' : '#f7d046'}
      transform={`rotate(${index * 20})`} />)}
    <circle r={8.5} fill="#6b3e1f" />
    {Array.from({ length: 12 }, (_, index) => <circle key={index} cx={Math.cos(index * 2.4) * (index % 3 + 2) * 1.7}
      cy={Math.sin(index * 2.4) * (index % 3 + 2) * 1.7} r={0.9} fill="#3d2210" />)}
  </g>
}

export function Chestnut({ x = 0, y = 0, s = 1, r = 0 }: P) {
  return <g transform={at(x, y, s, r)}>
    <path d="M0 -10 C7 -10 11 -1 10 5 C9 10 4 11.5 0 11.5 C-4 11.5 -9 10 -10 5 C-11 -1 -7 -10 0 -10Z" fill="#7a3a17" />
    <path d="M-9.6 6 C-5 9 5 9 9.6 6 C9 10 4 11.5 0 11.5 C-4 11.5 -9 10 -9.6 6Z" fill="#d6ae7e" />
    <path d="M0 -10 L0 -13" stroke="#5a2a10" strokeWidth={1.6} strokeLinecap="round" />
    <ellipse cx={-4} cy={-3} rx={2} ry={4} fill="#fff" opacity={0.25} />
  </g>
}

export function Holly({ x = 0, y = 0, s = 1, r = 0 }: P) {
  const leaf = 'M0 0 C4 -3 6 -2 9 -5 C9 -2 11 -1 13 -1 C11 1 11 3 12 5 C9 4 7 6 5 8 C4 5 2 4 0 0Z'
  return <g transform={at(x, y, s, r)}>
    <path d={leaf} fill="#2f6b3c" transform="rotate(-30)" />
    <path d={leaf} fill="#3c7f48" transform="scale(-1 1) rotate(-30)" />
    <circle cx={-2} cy={-2} r={2.4} fill="#c8102e" /><circle cx={2} cy={-2.5} r={2.4} fill="#d81f3a" /><circle cy={1} r={2.4} fill="#b30d27" />
  </g>
}

export function Icicle({ x = 0, y = 0, s = 1, length = 12 }: P & { length?: number }) {
  return <path transform={at(x, y, s)} d={`M-2.4 0H2.4L0 ${length}Z`} fill="#d8eef9" stroke="#a7cde3" strokeWidth={0.6} strokeLinejoin="round" />
}

export function Bonnet({ x = 0, y = 0, s = 1, r = 0 }: P) {
  return <g transform={at(x, y, s, r)}>
    <path d="M-10 5C-7 -5 1 -12 12 -11C8 -7 6 -2 6 5Z" fill="#c8102e" />
    <rect x={-12} y={3} width={20} height={6} rx={3} fill="#fbfbf7" stroke="#e3e1d8" strokeWidth={0.6} />
    <circle cx={12} cy={-11} r={3.6} fill="#fbfbf7" stroke="#e3e1d8" strokeWidth={0.6} />
  </g>
}

/** Branche de sapin le long de l'axe horizontal, de 0 à la longueur indiquée. */
export function FirBranch({ x = 0, y = 0, s = 1, r = 0, length = 120 }: P & { length?: number }) {
  const needles = []
  for (let position = 6; position < length; position += 4.5) {
    const size = 9 * (1 - position / length / 1.6)
    needles.push(<path key={position} d={`M${position} 0L${position + size * 0.7} ${-size}M${position} 0L${position + size * 0.7} ${size}`}
      stroke={position % 9 < 4.5 ? '#2f6b3c' : '#43864f'} strokeWidth={1.6} strokeLinecap="round" />)
  }
  return <g transform={at(x, y, s, r)}>
    <path d={`M0 0L${length} 0`} stroke="#5b4030" strokeWidth={2.2} strokeLinecap="round" />
    {needles}
  </g>
}

/** Rameau générique (fleuri, automnal ou givré) avec une ramification. */
function Twig({ length, color = '#6b4a35' }: { length: number; color?: string }) {
  return <path d={`M0 0 C${length * 0.3} -6 ${length * 0.6} -4 ${length} -14M${length * 0.45} -5 C${length * 0.55} -18 ${length * 0.7} -24 ${length * 0.8} -30`}
    stroke={color} strokeWidth={2.6} fill="none" strokeLinecap="round" />
}

export function BlossomBranch({ x = 0, y = 0, s = 1, r = 0, length = 130 }: P & { length?: number }) {
  const flowers: [number, number, number][] = [[0.22, -4, 0.9], [0.4, -6, 1.1], [0.62, -8, 1], [0.86, -12, 0.85], [0.58, -20, 0.9], [0.77, -29, 0.8]]
  return <g transform={at(x, y, s, r)}>
    <Twig length={length} />
    {flowers.map(([position, offset, size], index) => <Flower key={index} x={length * position} y={offset} s={size}
      color={index % 2 ? '#f7c3d2' : '#f4a7bd'} heart="#e06d93" r={index * 17} />)}
    <circle cx={length * 0.98} cy={-16} r={2.6} fill="#e98aa8" /><circle cx={length * 0.3} cy={-9} r={2.2} fill="#e98aa8" />
  </g>
}

export function AutumnBranch({ x = 0, y = 0, s = 1, r = 0, length = 130 }: P & { length?: number }) {
  const leaves: [number, number, string, number][] = [[0.25, 6, '#d9622b', 160], [0.45, -12, '#e8a33d', 20], [0.65, 4, '#b8372a', 150],
    [0.85, -20, '#d9622b', 40], [0.75, -34, '#e8a33d', -10], [0.5, -26, '#c9502a', 10]]
  return <g transform={at(x, y, s, r)}>
    <Twig length={length} color="#5b3a24" />
    {leaves.map(([position, offset, color, angle], index) => <MapleLeaf key={index} x={length * position} y={offset} s={0.95} color={color} r={angle} />)}
  </g>
}

export function FrostBranch({ x = 0, y = 0, s = 1, r = 0, length = 130 }: P & { length?: number }) {
  return <g transform={at(x, y, s, r)}>
    <Twig length={length} color="#7a6a63" />
    <path d={`M2 -2 C${length * 0.3} -8 ${length * 0.6} -6 ${length - 2} -16`} stroke="#f4fbff" strokeWidth={1.6} fill="none" strokeLinecap="round" strokeDasharray="5 3" />
    {[0.2, 0.36, 0.52, 0.68, 0.84].map((position, index) => <Icicle key={position} x={length * position} y={-3 - position * 10} length={7 + (index % 3) * 4} />)}
    {[0.5, 0.7, 0.78].map((position, index) => <circle key={position} cx={length * position} cy={-14 - index * 7} r={1.6} fill="#f4fbff" stroke="#b9d9ec" strokeWidth={0.5} />)}
  </g>
}

/** Toile d'araignée accrochée dans l'angle supérieur gauche (0, 0). */
export function Web({ size = 90 }: { size?: number }) {
  const angles = [0, 22, 45, 68, 90].map(angle => (angle * Math.PI) / 180)
  const point = (angle: number, radius: number) => [Math.cos(angle) * radius, Math.sin(angle) * radius]
  return <g stroke="var(--deco-web)" strokeWidth={0.9} fill="none" opacity={0.85}>
    {angles.map(angle => { const [x, y] = point(angle, size); return <path key={angle} d={`M0 0L${x.toFixed(1)} ${y.toFixed(1)}`} /> })}
    {[0.3, 0.52, 0.74, 0.95].map(ratio => <path key={ratio} d={angles.slice(1).map((angle, index) => {
      const [x1, y1] = point(angles[index], size * ratio)
      const [x2, y2] = point(angle, size * ratio)
      const [mx, my] = point((angle + angles[index]) / 2, size * ratio * 0.86)
      return `${index ? '' : `M${x1.toFixed(1)} ${y1.toFixed(1)}`}Q${mx.toFixed(1)} ${my.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`
    }).join(' ')} />)}
  </g>
}

export function Confetti({ x = 0, y = 0, r = 0, color = gold }: Colored) {
  return <rect transform={at(x, y, 1, r)} x={-1.6} y={-3.2} width={3.2} height={6.4} rx={0.8} fill={color} />
}

// ----------------------------------------------------------------------------------------------
// Compositions par thème
// ----------------------------------------------------------------------------------------------


export function Gift({ x = 0, y = 0, s = 1, r = 0, color = '#b92d41' }: Colored) {
  return <g transform={at(x, y, s, r)} stroke="#71432a" strokeWidth={0.65} strokeLinejoin="round">
    <path d="M-9 -4H9V9H-9Z" fill={color} />
    <path d="M-10 -6H10V-2H-10Z" fill={color} />
    <path d="M-1.6 -6H1.6V9H-1.6Z" fill="#ffd176" />
    <path d="M0 -6C-13 -6 -7 -16 0 -7C7 -16 13 -6 0 -6Z" fill="#ffd176" />
  </g>
}

export function Bell({ x = 0, y = 0, s = 1, r = 0 }: P) {
  return <g transform={at(x, y, s, r)}>
    <circle cy={8} r={3} fill="#955525" />
    <path d="M-9 6C-4 3 -8 -9 0 -9S4 3 9 6Q0 10 -9 6Z" fill="#f3bd51" stroke="#985928" />
    <path d="M-4 3Q-3 -5 -1 -6M-7 6Q0 8 7 6" fill="none" stroke="#fff1ba" strokeLinecap="round" />
    <path d="M0 -9C-10 -8 -9 -16 0 -11C9 -16 10 -8 0 -9Z" fill="#c45c67" />
  </g>
}

export function Ghost({ x = 0, y = 0, s = 1, r = 0 }: P) {
  return <g transform={at(x, y, s, r)}>
    <path d="M-12 9C-8 7 -10 -10 0 -10S8 7 12 9Q9 14 5 10Q1 14 -3 10Q-8 14 -12 9Z" fill="#f6efff" stroke="#74628e" />
    <path d="M-5 -2v2m7 -2v2m-5 4q2 2 4 0" fill="none" stroke="#4a345f" strokeWidth={1.4} strokeLinecap="round" />
  </g>
}

export function OakLeaf({ x = 0, y = 0, s = 1, r = 0, color = '#bc6850' }: Colored) {
  return <g transform={at(x, y, s, r)}>
    <path d="M0 9C-10 10 -11 4 -7 2C-15 -1 -10 -7 -5 -5C-8 -13 7 -14 5 -5C12 -9 14 0 7 2C13 4 8 10 0 9Z" fill={color} stroke="#8b4941" />
    <path d="M0 12V-8M0 5L-6 2M0 2L6 -3" fill="none" stroke="#f8cc85" strokeLinecap="round" />
  </g>
}

export function Acorn({ x = 0, y = 0, s = 1, r = 0 }: P) {
  return <g transform={at(x, y, s, r)} stroke="#6c452e" strokeWidth={0.8}>
    <path d="M-6 -2Q-8 7 0 12Q8 7 6 -2Z" fill="#d79b51" />
    <path d="M-7 -1Q-9 -9 0 -9Q8 -9 7 -1Q0 2 -7 -1Z" fill="#855c48" />
    <path d="M-5 -4L4 -7M-2 -2L5 -5M0 -9Q0 -12 2 -13" fill="none" stroke="#d4ab7f" />
  </g>
}

export function Bee({ x = 0, y = 0, s = 1, r = 0 }: P) {
  return <g transform={at(x, y, s, r)}>
    <path d="M-2 -2C-16 -7 -8 -17 -2 -5C0 -16 9 -14 6 -6L3 -1Z" fill="#e1f3fa" stroke="#6698ac" />
    <ellipse rx={8.5} ry={5.5} fill="#f4ba36" stroke="#654725" />
    <path d="M-3 -4Q-4 0 -2 5M1 -5Q0 1 2 5" fill="none" stroke="#654725" strokeWidth={2} />
    <circle cx={5.8} cy={-1} r={0.8} fill="#372f2a" />
  </g>
}

/** Le bord blanc irrégulier évoque une accumulation de neige sur un coin de couverture. */
export function SnowDrift({ shape = 0, frost = false, mirrored = false }: { shape?: number; frost?: boolean; mirrored?: boolean }) {
  const edges = [
    'M15 0h85v28q-6 1-11-5-5-5-15-3-11 2-17-6-6-5-16-5Q28 9 15 0Z',
    'M24 0h76v23q-9-6-17-5-8 3-13-3-6-4-16-2Q42 10 24 0Z',
    'M5 0h95v19q-7-2-14 1-11 3-20-4-5-4-14-3-11 0-17-6Q25 3 5 0Z',
    'M30 0h70v30q-5 1-8-4-5-8-15-6-9 1-15-5-7-7-16-8Z',
  ]
  const path = edges[shape]
  return <g transform={mirrored ? 'translate(100 0) scale(-1 1)' : undefined}>
    <path d={path} fill="none" stroke="#8bb4cb" strokeOpacity=".73" strokeWidth="1.1" transform="translate(0 1)" />
    <path d={path} fill="#f3fbff" />
    <path d="M54 1q8 6 18 5m13 5 6 1m-2-7 8 2" stroke="#ccdfed" strokeWidth="1.05" fill="none" strokeLinecap="round" />
    {frost && <g><Icicle x={76} y={14} length={14} /><Icicle x={91} y={15} length={22} /><Icicle x={98} y={17} length={11} /></g>}
  </g>
}

/**
 * Crêpe fine pliée en quatre, telle qu'on la sert en France : pointe en bas à gauche, bord arrondi
 * où se devinent les quatre épaisseurs de pâte, teinte claire marbrée de dentelle dorée (et non
 * de points sombres), voile de sucre glace. Lisible même en petit.
 */
export function FoldedCrepe({ x = 0, y = 0, s = 1, r = 0 }: P) {
  const sector = 'M-10 9L11 9A21 21 0 0 0 -10 -12Z'
  return <g transform={at(x, y, s, r)} strokeLinejoin="round" strokeLinecap="round">
    <path d={sector} transform="translate(1.5 1.2)" fill="#efc77e" stroke="#b98242" strokeWidth={0.6} />
    <path d={sector} transform="translate(0.75 0.6)" fill="#f5d797" stroke="#c48f4e" strokeWidth={0.5} />
    <path d={sector} fill="#fbe6b4" stroke="#b98242" strokeWidth={0.75} />
    {/* Dentelle de cuisson : fines marbrures claires, irrégulières. */}
    <path d="M-7 5q3-2 6 0t6-1M-8-1q2-2 5-1t4-2M-6-7q2 0 3-2M2 1q2-1 4 0M-3 7q1-1 3 0" fill="none" stroke="#e2b066" strokeWidth={1.1} opacity={0.85} />
    <path d="M5.6 4.2q1.4-1 2.6-.2M-4 2q1.5-1 3 0" fill="none" stroke="#d9a45a" strokeWidth={0.8} opacity={0.7} />
    {/* Pliures : la pointe montre les plis superposés. */}
    <path d="M-10 9-6 -1M-10 9 0 5" fill="none" stroke="#d7a35d" strokeWidth={0.6} opacity={0.8} />
    <g fill="#fffdf7">
      <circle cx={-3} cy={-3} r={0.55} /><circle cx={1} cy={-6} r={0.5} /><circle cx={4} cy={0} r={0.55} /><circle cx={-6} cy={3} r={0.45} /><circle cx={0} cy={3} r={0.5} />
    </g>
  </g>
}

export function Lemon({ x = 0, y = 0, s = 1, r = 0 }: P) {
  return <g transform={at(x, y, s, r)} strokeLinecap="round">
    <path d="M-10 3A10 10 0 0 1 10 3Z" fill="#edbd50" stroke="#966b32" strokeWidth="1" />
    <path d="M-7 2A7 7 0 0 1 7 2Zm7 0V-4m0 6-4-5m4 5 4-5" fill="#fff0a8" stroke="#fff9d1" strokeWidth=".75" strokeLinejoin="round" />
  </g>
}

export function RibbonBow({ x = 0, y = 0, s = 1, r = 0, color = '#b74b68' }: Colored) {
  return <g transform={at(x, y, s, r)} fill={color} stroke="#753850" strokeWidth=".75" strokeLinejoin="round">
    <path d="M0 1Q-9-8-11-4Q-13 0-8 4Q-4 6 0 1Q6 6 10 3Q13-1 10-4Q6-6 0 1Z" />
    <path d="M-2 2-8 10l5-1 1 3 4-9m-3 0 6 9 1-3 5 1-9-9" />
    <ellipse rx="2.6" ry="2.4" fill="#db849a" />
  </g>
}

export function HeartBalloon({ x = 0, y = 0, s = 1, r = 0, color = '#dc7697' }: Colored) {
  return <g transform={at(x, y, s, r)}>
    <path d="M0 10Q-4 17 2 21Q7 24 1 31" fill="none" stroke="#dcb1b8" strokeWidth="1.1" />
    <Heart color={color} /><path d="m0 9-2 4h4Z" fill={color} />
  </g>
}

export function MidnightClock({ x = 0, y = 0, s = 1 }: P) {
  return <g transform={at(x, y, s)}>
    <circle r="28" fill="#b07f47" stroke="#f6d893" strokeWidth="2" />
    <circle r="23.5" fill="#2b2941" stroke="#ead0a1" strokeWidth="1.2" />
    {[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map(angle =>
      <path key={angle} d="M0-20v3" transform={`rotate(${angle})`} stroke="#f1dbae" strokeWidth="1.6" strokeLinecap="round" />)}
    <path d="M0 0v-15m0 15 2-12" fill="none" stroke="#fff0c8" strokeWidth="1.7" strokeLinecap="round" />
    <circle r="2" fill="#efc787" />
  </g>
}

export function Mushroom({ x = 0, y = 0, s = 1, r = 0 }: Colored) {
  return <g transform={at(x, y, s, r)} strokeLinejoin="round">
    <path d="M-2-3Q0 3-4 9Q0 12 4 9Q2 4 4-3Z" fill="#f0d7b4" stroke="#986e55" strokeWidth=".8" />
    <path d="M-11-3q1-8 8-8Q7-13 11-4Q9 1 0-1Q-7 1-11-3Z" fill="#b96350" stroke="#81483f" strokeWidth=".85" />
    <path d="M-7-6q2-2 5-2m4 1 2-.3" fill="none" stroke="#efbc92" strokeWidth="1.35" strokeLinecap="round" />
  </g>
}
