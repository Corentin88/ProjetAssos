import type { ThemeArt } from '../art'
import { Cocarde, Confetti, Pennant, blue, red } from './motifs'
import { pick } from './palette'
import { FlagPole, Mirror, Vine, lightFrieze } from './frames'

export default {
  accent: '#356ab7',
  action: <Cocarde s={.73} />,
  // Feux d'artifice fins sur canevas : bleu, blanc, rouge, quelques étincelles dorées.
  passage: { duration: 9, fireworks: { colors: ['#2457c5', '#e0283a', '#3b6fd8', '#d3263a', '#1f4fa8', '#e84a58'], sparkles: ['#f4f6fa', '#f4f6fa', '#e8b84a'] } },
  emblem: <Cocarde s={0.7} y={-2} />,
  // Cartes : accents tricolores fins (écharpe, fanions, cocarde) plutôt que des drapeaux miniatures.
  cards: [
    { end: <><TricolorSash d="M48 7C60 6 72 8 84 11" /><Cocarde x={88} y={11} s={0.52} /></> },
    { start: <Mirror width={100}><g fill="none" stroke="#6b6f7a" strokeWidth={0.6}><path d="M46 1Q70 12 99 9" /></g>
      {[[56, 5.6, blue], [68, 8.6, '#f7f7f4'], [80, 9.6, red], [92, 9.4, blue]].map(([x, y, color], index) =>
        <path key={index} d="M-3.2 0H3.2L0 11Z" transform={`translate(${x} ${y}) rotate(${index * 3 - 4})`} fill={color as string}
          stroke="#4a4f5c55" strokeWidth={0.4} strokeLinejoin="round" />)}</Mirror> },
    { end: <><TricolorSash d="M50 6C66 7 80 12 90 27" />
      {[[60, 15, blue, 25], [74, 20, red, -20], [82, 33, blue, 40]].map(([x, y, color, r]) =>
        <Confetti key={`${x}`} x={x as number} y={y as number} r={r as number} color={color as string} />)}</> },
  ],
  banner: {
    // Fanions tricolores tendus d'un angle à l'autre, drapeaux français hissés sur les côtés.
    garland: { line: '#6b6f7a', swags: 2, sag: 6, count: 7, size: 8, item: index => <path className="deco-swing"
      d="M-8 0H8L0 15Z" fill={pick([blue, '#f7f7f4', red], index)} stroke="#4a4f5c66" strokeWidth={0.6} strokeLinejoin="round" /> },
    pieces: [
      { at: 'top-left', box: [120, 110], height: 42, art: <FlagPole /> },
      { at: 'top-right', box: [120, 110], height: 42, art: <Mirror width={120}><FlagPole /></Mirror> },
    ],
  },
  garland: { line: '#5b5b5b', spacing: 28, sag: 3, item: index => <Pennant color={pick([blue, '#f4f4f4', red], index)} s={0.85} /> },
  particles: { motion: 'fall', count: 29, mobileCount: 15, shape: index =>
    <Confetti color={pick([blue, 'var(--deco-tricolor-white)', red], index)} r={index * 41} /> },
  footer: lightFrieze([blue, 'var(--deco-tricolor-white)', red], 40),
  logo: <Cocarde s={0.62} />,
  // Décor des marges latérales (desktop large) : motif vertical répété le long du bord.
  sides: { tile: 240, art: <>
      <Vine tile={240} x={10} color={blue} width={2.2} /><Vine tile={240} x={14} color="var(--deco-tricolor-white)" width={2.2} /><Vine tile={240} x={18} color={red} width={2.2} />
      <Cocarde x={44} y={120} s={0.6} />
      {[[60, 30, blue, 20], [84, 74, red, -30], [52, 182, blue, 40], [80, 214, red, 10], [70, 150, 'var(--deco-tricolor-white)', -15]].map(([x, y, color, r]) =>
        <Confetti key={`${x}-${y}`} x={x as number} y={y as number} r={r as number} color={color as string} />)}
    </> },
} satisfies ThemeArt

/**
 * Ruban tricolore fin le long du tracé donné (repère de carte 100 × 52) : trois filets parallèles
 * bleu, blanc, rouge sur un liseré discret qui garde le blanc lisible sur une photo claire.
 */
function TricolorSash({ d }: { d: string }) {
  return <g fill="none" strokeLinecap="round" strokeWidth={2.2}>
    <path d={d} stroke="#1d2433" strokeOpacity={0.2} strokeWidth={8.2} />
    <path d={d} stroke={blue} transform="translate(.8 -2.1)" />
    <path d={d} stroke="#f7f7f4" />
    <path d={d} stroke={red} transform="translate(-.8 2.1)" />
  </g>
}
