import type { ThemeArt } from '../art'
import { Acorn, AutumnBranch, MapleLeaf, OakLeaf } from './motifs'
import { pick } from './palette'
import { AutumnCorner, LeafEdge, NutsCorner, lightFrieze } from './frames'

export default {
  accent: '#b66332',
  action: <><OakLeaf x={3} y={1} s={.63} r={29} color="#c4864c" /><MapleLeaf x={-4} y={-3} s={.48} r={-37} color="#a75b47" /></>,
  emblem: <MapleLeaf s={0.9} color="#d9622b" />,
  cards: [
    { end: <><MapleLeaf x={89} y={10} s={.93} r={122} /><OakLeaf x={70} y={10} s={.64} r={-58} color="#e0a254" /><OakLeaf x={95} y={27} s={.56} r={19} color="#a75e47" /></> },
    { start: <><OakLeaf x={9} y={8} s={.9} r={-74} color="#ad6144" /><MapleLeaf x={28} y={7} s={.68} r={-19} color="#d4954d" /></>, end: <MapleLeaf x={94} y={12} s={.7} r={17} color="#dda056" /> },
    { end: <><OakLeaf x={81} y={12} s={.94} r={-41} color="#b76a48" /><MapleLeaf x={95} y={10} s={.76} r={54} color="#c28346" /><Acorn x={63} y={13} s={.54} r={-25} /></> },
  ],
  banner: {
    // Branche automnale le long du bord haut, feuilles mortes accumulées au sol.
    pieces: [
      { at: 'top-left', box: [220, 90], height: 40, art: <AutumnCorner /> },
      { at: 'bottom', box: [1000, 60], height: 13, art: <LeafEdge /> },
      { at: 'bottom-right', box: [120, 60], height: 24, art: <NutsCorner /> },
    ],
  },
  garland: { line: '#6b4a35', spacing: 36, sag: 5, item: index => <g className="deco-swing">
    <MapleLeaf y={10} s={0.62} r={180 + (index % 3) * 15} color={pick(['#d9622b', '#e8a33d', '#b8372a'], index)} />
  </g> },
  footer: lightFrieze(['#d9622b', '#e8a33d', '#b8372a'], 44, 'leaf'),
  particles: { motion: 'fall', count: 29, mobileCount: 15, shape: index => index % 2
    ? <OakLeaf s={0.82} r={index * 40} />
    : <MapleLeaf s={0.88} r={index * 40} color={pick(['#d9622b', '#e8a33d', '#b8372a', '#c9502a'], index)} /> },
  // Décor des marges latérales (desktop large) : motif vertical répété le long du bord.
  sides: { tile: 260, art: <>
      <AutumnBranch x={6} y={-2} length={120} r={80} s={0.8} />
      <MapleLeaf x={50} y={170} s={0.9} r={40} color="#d9622b" /><OakLeaf x={72} y={120} s={0.8} r={-30} color="#c9502a" />
      <Acorn x={26} y={226} s={0.8} r={10} /><MapleLeaf x={84} y={230} s={0.6} r={-60} color="#e8a33d" />
    </> },
} satisfies ThemeArt
