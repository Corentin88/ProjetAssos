import type { ThemeArt } from '../art'
import { Cornflower, TricolorRibbon } from './motifs'
import { MemorialBouquet, Vine, lightFrieze } from './frames'

const memorialFrieze = { spacing: 48, sag: 0, item: (index: number) => index % 3 === 1
  ? <Cornflower s={0.46} />
  : <path d="M-14 0H14" stroke="#a2afc6" strokeWidth={0.9} /> }

export default {
  accent: '#5174ab',
  action: <TricolorRibbon x={-9} length={19} r={-22} />,
  emblem: <Cornflower s={0.95} />,
  cards: [
    { end: <><Cornflower x={88} y={12} r={17} stem={13} s={.77} /><Cornflower x={77} y={17} r={-12} stem={10} s={.59} /></> },
    { end: <><Cornflower x={83} y={15} r={21} stem={12} s={.88} /><Cornflower x={95} y={10} r={-9} stem={10} s={.6} /></> },
  ],
  banner: {
    // Bouquet de bleuets noué d'un ruban tricolore, sobre, dans un seul angle.
    pieces: [
      { at: 'bottom-left', box: [120, 120], height: 54, art: <MemorialBouquet /> },
      { at: 'bottom-right', box: [80, 90], height: 34, wide: true, art: <>
        <Cornflower x={50} y={30} s={1.3} r={12} stem={50} /><Cornflower x={28} y={44} s={1.05} r={-14} stem={40} />
      </> },
    ],
  },
  garland: memorialFrieze,
  footer: lightFrieze(['#5174ab', '#a2afc6', '#c64457'], 48),
  logo: <Cornflower s={0.6} />,
  // Décor des marges latérales (desktop large) : motif vertical répété le long du bord.
  sides: { tile: 260, art: <>
      <Vine tile={260} color="#72916b" width={1.2} />
      <Cornflower x={28} y={64} s={0.85} r={20} /><Cornflower x={6} y={190} s={0.7} r={-18} />
    </> },
} satisfies ThemeArt
