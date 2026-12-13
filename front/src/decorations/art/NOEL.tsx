import type { ThemeArt } from '../art'
import { Bauble, Bonnet, Bulb, FirBranch, Holly, SnowDrift, Snowflake, Star, gold, red } from './motifs'
import { christmasLights, pick } from './palette'

import sleigh from './santa-sleigh.svg?url&no-inline'
import { FirCorner, Mirror, SnowEdge, Vine, lightFrieze } from './frames'

export default {
  accent: '#bb344d',
  action: <path d="M-11-3Q-7-7-3-5q3 0 5-2 4-2 9 2l1 5q-5 1-7-2Q1 1-3-1T-11 0Z" fill="#f3fbff" stroke="#87afc8" strokeWidth="1.15" />,
  passage: { image: sleigh, duration: 9, reverse: true },
  emblem: <><Bauble y={-12} s={1.1} color={red} /><Holly x={7} y={-9} s={0.45} /></>,
  cards: [
    { start: <SnowDrift shape={1} mirrored />, end: <SnowDrift shape={0} /> },
    { start: <SnowDrift shape={3} mirrored />, end: <SnowDrift shape={2} /> },
    { start: <SnowDrift shape={2} mirrored />, end: <SnowDrift shape={1} /> },
    { start: <SnowDrift shape={0} mirrored />, end: <SnowDrift shape={3} /> },
  ],
  banner: {
    // Branches de sapin dans les angles hauts, guirlande lumineuse tendue entre elles, neige au sol.
    garland: { line: '#3d5a40', swags: 2, sag: 7, count: 6, size: 9,
      item: index => <Bulb s={1.25} color={pick(christmasLights, index)} delay={-index * 0.53} /> },
    pieces: [
      { at: 'top-left', box: [190, 110], height: 44, art: <FirCorner /> },
      { at: 'top-right', box: [190, 110], height: 44, art: <Mirror width={190}><FirCorner baubles={[gold, '#2b5fb0', red]} /></Mirror> },
      { at: 'bottom', box: [1000, 60], height: 12, art: <SnowEdge /> },
    ],
  },
  garland: { line: '#526b54', spacing: 38, sag: 7, item: index => <>
    <FirBranch x={-19} y={-3} length={35} r={-9} />
    <Bulb color={pick(christmasLights, index)} s={1.36} delay={-(index % 5) * 0.7} />
  </> },
  footer: lightFrieze(['#e8eef2', '#d4a93c', '#c8102e'], 46, 'flake'),
  particles: { motion: 'fall', count: 48, mobileCount: 20, size: [17, 36],
    shape: index => <Snowflake variant={index} r={index * 19} s={index % 4 ? 0.88 : 1.04} frosted /> },
  logo: <Bonnet s={1.12} r={-15} />,
  // Décor des marges latérales (desktop large) : motif vertical répété le long du bord.
  sides: { tile: 260, art: <>
      <Vine tile={260} color="#3d5a40" width={1.6} />
      <FirBranch x={18} y={26} length={58} r={24} /><FirBranch x={8} y={156} length={52} r={-18} />
      <path d="M26 66V82" stroke="#a87d1f" strokeWidth={0.8} /><Bauble x={26} y={80} s={1.05} color={red} />
      <Bulb x={6} y={118} s={1.1} color="#ffc957" /><Bulb x={18} y={212} s={1.1} color="#48c88a" />
      <Snowflake x={74} y={48} s={1.15} variant={1} frosted /><Snowflake x={58} y={128} s={0.7} variant={2} frosted />
      <Snowflake x={86} y={196} s={0.9} frosted /><Star x={52} y={238} s={0.55} />
    </> },
} satisfies ThemeArt
