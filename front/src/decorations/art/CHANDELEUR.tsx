import type { ThemeArt } from '../art'
import { Crepe, FoldedCrepe, Lemon } from './motifs'
import { Strawberry } from './fruit-art'
import { CrepeStack, FlippingPan, Picture, Vine, lightFrieze } from './frames'
// « Food Divine Crepes », glitch, domaine public : https://openclipart.org/detail/209561/food-divine-crepes
import strawberryCrepe from './strawberry-crepe.svg?url&no-inline'

export default {
  accent: '#bc7938',
  action: <FoldedCrepe s={.78} r={12} />,
  emblem: <Crepe s={0.85} />,
  cards: [
    // Assiette de crêpe roulée aux fraises : la plus reconnaissable, même en petit.
    { end: <><ellipse cx="72" cy="33" rx="28" ry="7" fill="#f7f3ea" stroke="#b9a98f" strokeWidth=".9" />
      <Picture href={strawberryCrepe} x={44} y={14} width={56} height={19} /><Lemon x={95} y={36} s={.8} r={-8} /></> },
    { end: <><CrepeStack x={76} y={30} s={.72} /><Strawberry x={94} y={36} s={.75} r={18} /></> },
    { end: <><FoldedCrepe x={80} y={20} s={1.55} r={6} /><path d="M68 18q6-5 10 0t10-1" fill="none" stroke="#6b3a22" strokeWidth="1.6" strokeLinecap="round" /><Strawberry x={60} y={14} s={.7} r={-23} /></> },
  ],
  banner: {
    // Poêle et crêpe retournée dans un angle, assiette gourmande dans l'autre, centre dégagé.
    pieces: [
      { at: 'bottom-left', box: [150, 130], height: 54, art: <g transform="translate(70 108) scale(1.4)"><FlippingPan /></g> },
      { at: 'bottom-right', box: [170, 90], height: 38, art: <>
        <ellipse cx="96" cy="74" rx="68" ry="14" fill="#f7f3ea" stroke="#b9a98f" strokeWidth="1.4" />
        <ellipse cx="96" cy="72" rx="52" ry="9" fill="#ece4d4" />
        <CrepeStack x={66} y={70} s={1.15} />
        <Picture href={strawberryCrepe} x={86} y={46} width={84} height={29} />
        <Lemon x={152} y={74} s={1.05} r={-8} />
      </> },
    ],
  },
  garland: { line: '#c98a3c', spacing: 50, sag: 5, item: index => index % 2
    ? <g className="deco-swing"><path d="M0 0V4" stroke="#c98a3c" /><Crepe y={10} s={0.55} /></g>
    : <g className="deco-swing"><path d="M0 0V4" stroke="#c98a3c" /><circle cy={10} r={4.5} fill="#f6e05e" stroke="#d9b52f" /></g> },
  particles: { motion: 'fall', count: 15, mobileCount: 9, shape: index => index % 3
    ? <Crepe s={0.62} r={index * 23} />
    : <path d="M-5 3A6 6 0 0 1 5 -3Z" fill="#eed375" stroke="#ab7d38" strokeWidth={0.9} /> },
  footer: lightFrieze(['#e8b45c', '#fbe6b4', '#c98a3c'], 46),
  // Décor des marges latérales (desktop large) : motif vertical répété le long du bord.
  sides: { tile: 250, art: <>
      <Vine tile={250} color="#c98a3c" width={1.2} dash="1 5" />
      <FoldedCrepe x={38} y={58} s={1.15} r={-8} /><Lemon x={62} y={138} s={0.85} r={20} />
      <FoldedCrepe x={24} y={204} s={0.95} r={24} />
      {[[70, 30], [84, 96], [50, 170], [88, 228], [30, 110]].map(([cx, cy]) => <circle key={cx} cx={cx} cy={cy} r={1.4} fill="#f2d58f" />)}
    </> },
} satisfies ThemeArt
