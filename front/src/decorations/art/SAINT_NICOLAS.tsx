import type { ThemeArt } from '../art'
import { Crosier, FirBranch, Gingerbread, Mitre, RibbonBow, Star, goldDark } from './motifs'
import { Procession } from './procession'
import { Mandarin, Vine, lightFrieze } from './frames'

export default {
  accent: '#a84e33',
  action: <><Gingerbread s={.8} /><RibbonBow y={-1} s={.29} color="#b73752" /></>,
  passage: { illustration: <Procession />, duration: 12, position: 'bottom' },
  emblem: <Mitre s={0.55} y={1} />,
  cards: [
    { end: <><FirBranch x={100} y={-3} length={65} r={155} /><RibbonBow x={75} y={13} s={.66} /><Star x={52} y={21} s={.48} /></> },
    { end: <><FirBranch x={100} y={0} length={54} r={170} /><Star x={80} y={13} s={.65} /><Star x={93} y={23} s={.44} /><RibbonBow x={57} y={11} s={.52} /></> },
    { end: <><FirBranch x={100} y={1} length={60} r={158} /><Gingerbread x={82} y={23} s={.72} /><RibbonBow x={64} y={13} s={.43} /><Star x={97} y={16} s={.37} /></> },
  ],
  banner: {
    // Cordon de pains d'épices et d'étoiles ; mitre, crosse et mandarines posées dans l'angle.
    garland: { line: '#9c2f3c', swags: 2, sag: 6, count: 5, size: 10, item: index => index % 2
      ? <g className="deco-swing"><path d="M0 0V3" stroke="#9c2f3c" /><Star y={9} s={0.6} /></g>
      : <g className="deco-swing"><path d="M0 0V4" stroke="#9c2f3c" /><Gingerbread y={14} s={0.78} /></g> },
    pieces: [
      { at: 'bottom-right', box: [150, 110], height: 46, art: <>
        <Crosier x={118} y={48} s={1.25} r={8} />
        <Mitre x={84} y={80} s={1.45} r={-8} />
        <Mandarin x={40} y={98} s={1.15} /><Mandarin x={60} y={101} s={0.95} r={40} /><Gingerbread x={128} y={96} s={1.05} r={12} />
      </> },
    ],
  },
  garland: { line: '#b5122b', spacing: 52, sag: 6, item: index => index % 2
    ? <Gingerbread y={10} s={0.62} /> : <g className="deco-swing"><path d="M0 0V3" stroke={goldDark} /><Star y={10} s={0.65} /></g> },
  footer: lightFrieze(['#d4a93c', '#f1ca83', '#c9506f'], 44),
  particles: { motion: 'twinkle', count: 14, shape: index => <Star s={index % 3 ? 0.45 : 0.65} /> },
  logo: <Mitre s={0.55} r={-12} />,
  // Décor des marges latérales (desktop large) : motif vertical répété le long du bord.
  sides: { tile: 250, art: <>
      <Vine tile={250} color="#9c2f3c" width={1.5} />
      <path d="M26 54V64" stroke="#9c2f3c" /><Gingerbread x={26} y={76} s={0.95} />
      <Star x={8} y={150} s={0.65} /><Mandarin x={62} y={118} s={0.85} r={20} />
      <path d="M8 186V196" stroke="#9c2f3c" /><Gingerbread x={8} y={208} s={0.8} r={-8} />
      <Star x={70} y={36} s={0.45} /><Star x={84} y={200} s={0.5} />
    </> },
} satisfies ThemeArt
