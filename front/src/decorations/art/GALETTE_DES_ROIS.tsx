import type { ThemeArt } from '../art'
import { Confetti, Feve, Galette, KingCrown, Star, gold, goldDark, red } from './motifs'
import { pick } from './palette'
import { Vine, lightFrieze } from './frames'
import { RoyalCouple } from './royal-couple'

const paleGold = '#f3d58a'

/** Pendant de guirlande : couronne ou étoile au bout d'un fil, balancement léger quand l'animation est permise. */
const hanging = (index: number, crown: boolean) => <g className="deco-swing">
  <path d="M0 0V3" stroke={goldDark} />
  {crown ? <KingCrown y={9} s={0.5} />
    : <Star y={9} s={index % 2 ? 0.5 : 0.62} color={index % 2 ? paleGold : gold} className="deco-twinkle" />}
</g>

export default {
  accent: '#a8741c',
  action: <KingCrown s={0.75} r={-12} />,
  passage: { illustration: <RoyalCouple />, duration: 12, position: 'bottom' },
  emblem: <><KingCrown y={-5} s={0.6} r={-8} /><Galette y={4} s={0.95} /></>,
  cards: [
    { end: <><KingCrown x={84} y={14} s={0.95} r={12} /><Star x={62} y={10} s={0.48} /><Star x={95} y={34} s={0.34} color={paleGold} /><Confetti x={70} y={25} r={30} /></> },
    { end: <><Galette x={80} y={14} s={1.05} r={-6} /><Star x={58} y={8} s={0.42} /><Feve x={95} y={31} s={0.6} r={18} /></> },
    { end: <><path d="M44 2Q62 14 76 9T99 20" fill="none" stroke="#d8b257" strokeWidth="2" strokeLinecap="round" />
      <KingCrown x={88} y={9} s={0.6} r={-10} /><Star x={62} y={15} s={0.4} /><Feve x={74} y={25} s={0.55} /></> },
  ],
  banner: {
    // Cordon de couronnes et d'étoiles ; galette, couronne et fèves posées dans l'angle.
    garland: { line: goldDark, swags: 2, sag: 6, count: 5, size: 10, item: index => hanging(index, index % 2 === 0) },
    pieces: [
      { at: 'bottom-right', box: [160, 110], height: 46, art: <>
        <KingCrown x={112} y={50} s={2.1} r={8} />
        <Galette x={96} y={86} s={2.7} />
        <Feve x={146} y={100} s={1.1} r={12} /><Feve x={48} y={102} s={0.95} r={-20} />
        <Star x={58} y={48} s={0.7} /><Star x={148} y={26} s={0.5} color={paleGold} />
        <Confetti x={38} y={76} r={30} /><Confetti x={150} y={62} r={-24} color={red} />
      </> },
      { at: 'bottom-left', box: [110, 60], height: 24, wide: true, art: <>
        <Confetti x={16} y={44} r={20} /><Confetti x={40} y={30} r={-35} color={paleGold} /><Confetti x={70} y={48} r={60} color={red} />
        <Star x={30} y={50} s={0.45} /><Feve x={92} y={44} s={0.8} r={-12} />
      </> },
    ],
  },
  garland: { line: goldDark, spacing: 44, sag: 6, item: index => hanging(index, index % 3 === 1) },
  footer: lightFrieze([gold, paleGold, red], 46),
  // Scintillement sur place : étoiles et quelques confettis dorés, sans chute ni déplacement.
  particles: { motion: 'twinkle', count: 16, shape: index => index % 4 === 3
    ? <Confetti r={index * 41} color={pick([gold, paleGold], index)} />
    : <Star s={index % 3 ? 0.45 : 0.62} color={index % 2 ? paleGold : gold} /> },
  logo: <KingCrown s={0.62} r={-15} />,
  // Décor des marges latérales (desktop large) : motif vertical répété le long du bord.
  sides: { tile: 250, art: <>
      <Vine tile={250} color={goldDark} width={1.4} />
      <path d="M26 54V64" stroke={goldDark} /><KingCrown x={26} y={73} s={0.9} />
      <Star x={8} y={150} s={0.6} /><Galette x={64} y={118} s={1.3} r={-8} />
      <Feve x={84} y={36} s={0.8} r={20} /><Star x={70} y={206} s={0.45} color={paleGold} />
      <Confetti x={30} y={212} r={35} /><Star x={92} y={176} s={0.35} />
    </> },
} satisfies ThemeArt
