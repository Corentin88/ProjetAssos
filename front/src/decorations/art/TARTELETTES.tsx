import type { ThemeArt } from '../art'
import { Confetti, Pennant } from './motifs'
import { bunting, pick } from './palette'
import { Blueberry, Mirabelle, Raspberry, Strawberry, Tartlet } from './fruit-art'
import { Vine, lightFrieze } from './frames'

export default {
  accent: '#c65d61',
  action: <><Mirabelle x={4} y={3} s={.55} /><Strawberry x={-3} y={-1} s={.66} r={-16} /></>,
  emblem: <Tartlet s={.31} fruit="raspberry" />,
  cards: [
    { end: <><Strawberry x={82} y={16} s={1.04} r={16} /><Strawberry x={94} y={10} s={.63} r={-16} /></> },
    { end: <><Raspberry x={88} y={14} r={17} s={.91} /><Raspberry x={72} y={12} r={-25} s={.68} /></> },
    { end: <><Blueberry x={86} y={16} s={1.14} /><Blueberry x={73} y={8} s={.79} /><Blueberry x={96} y={8} s={.72} /></> },
    { end: <><Mirabelle x={83} y={13} s={1.18} r={-21} /><Mirabelle x={95} y={18} s={.66} r={18} /></> },
  ],
  banner: {
    // Fanions de fête de village, plateau de tartelettes posé dans l'angle.
    garland: { line: '#7a6a5a', swags: 2, sag: 6, count: 7, size: 8, item: index => <path className="deco-swing"
      d="M-8 0H8L0 15Z" fill={pick(bunting, index)} stroke="#00000026" strokeWidth={0.6} strokeLinejoin="round" /> },
    pieces: [
      { at: 'bottom-right', box: [190, 90], height: 40, art: <>
        <path d="M14 80Q20 66 40 64H170Q186 66 188 80Q186 88 170 88H30Q16 88 14 80Z" fill="#b0773f" stroke="#6f4423" strokeWidth="1.4" />
        <path d="M24 74H180" stroke="#d6a06a" strokeWidth="1.2" />
        <Tartlet x={64} y={52} s={0.95} fruit="mirabelle" /><Tartlet x={138} y={50} s={1.05} fruit="raspberry" />
        <Tartlet x={102} y={40} s={0.82} fruit="blueberry" />
      </> },
      { at: 'bottom-left', box: [100, 70], height: 30, wide: true, art: <>
        <Tartlet x={44} y={44} s={0.9} fruit="strawberry" /><Mirabelle x={86} y={58} s={1.2} /><Strawberry x={14} y={60} s={1.1} r={-20} />
      </> },
    ],
  },
  garland: { line: '#7a6a5a', spacing: 28, sag: 3, item: index => <Pennant color={pick(bunting, index)} s={0.85} /> },
  footer: lightFrieze(bunting, 40),
  particles: { motion: 'fall', count: 13, mobileCount: 8, shape: index => <Confetti color={pick(bunting, index)} r={index * 41} /> },
  // Décor des marges latérales (desktop large) : motif vertical répété le long du bord.
  sides: { tile: 240, art: <>
      <Vine tile={240} color="#7a6a5a" width={1.2} />
      {[[26, 30], [24, 74], [4, 150], [6, 196]].map(([x, y], index) => <path key={y} d={`M${x} ${y - 7}V${y + 7}l14-7Z`} fill={pick(bunting, index)} />)}
      <Mirabelle x={64} y={116} s={0.85} /><Strawberry x={56} y={220} s={0.75} r={-15} /><Raspberry x={80} y={44} s={0.7} />
    </> },
} satisfies ThemeArt
