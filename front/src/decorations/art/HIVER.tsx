import type { ThemeArt } from '../art'
import { Icicle, SnowDrift, Snowflake } from './motifs'
import { FrostCorner, IcicleEdge, SnowEdge, Vine, lightFrieze } from './frames'

export default {
  accent: '#6298ba',
  action: <><path d="M-11-5q11-4 22 0l1 4q-5-3-8-1-3 3-8 0-5 1-7-1Z" fill="#eefaff" stroke="#85a9c5" /><path d="M3-2v7m5-7v4" stroke="#85b5d1" strokeWidth="1.35" strokeLinecap="round" /></>,
  emblem: <Snowflake s={1.05} color="#6b9fc4" />,
  cards: [
    { start: <SnowDrift shape={2} mirrored />, end: <SnowDrift shape={1} frost /> },
    { start: <SnowDrift shape={3} mirrored frost />, end: <SnowDrift shape={0} /> },
    { start: <SnowDrift shape={0} mirrored frost />, end: <SnowDrift shape={2} frost /> },
  ],
  banner: {
    // Givre et stalactites au bord haut, branche givrée dans l'angle, neige au sol.
    pieces: [
      { at: 'top', box: [1000, 50], height: 13, art: <IcicleEdge /> },
      { at: 'top-left', box: [220, 90], height: 38, art: <FrostCorner /> },
      { at: 'bottom', box: [1000, 60], height: 11, art: <SnowEdge /> },
    ],
  },
  garland: { line: '#a7cde3', spacing: 30, sag: 2, item: index => index % 3 === 1
    ? <Snowflake y={9} s={0.55} color="#7fb0d2" /> : <Icicle length={8 + (index % 4) * 3} /> },
  footer: lightFrieze(['#cfe6f5', '#ffffff', '#8fb4cc'], 40, 'flake'),
  particles: { motion: 'fall', count: 44, mobileCount: 18, size: [15, 32], shape: index => <Snowflake variant={index} s={index % 4 ? 0.82 : 1} frosted /> },
  // Décor des marges latérales (desktop large) : motif vertical répété le long du bord.
  sides: { tile: 250, art: <>
      <Vine tile={250} color="#8fb4cc" width={1.2} />
      <Icicle x={26} y={60} length={16} /><Icicle x={4} y={180} length={12} />
      <Snowflake x={52} y={46} s={1.1} variant={1} frosted /><Snowflake x={30} y={128} s={0.75} variant={2} frosted />
      <Snowflake x={76} y={190} s={0.9} frosted /><circle cx={84} cy={110} r={1.6} fill="#f4fbff" stroke="#b9d9ec" strokeWidth={0.5} />
    </> },
} satisfies ThemeArt
