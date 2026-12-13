import type { ThemeArt } from '../art'
import { Bat, Pennant, Pumpkin, Star, Web } from './motifs'
import { pick } from './palette'
import { Mirror, Vine, WebCorner, lightFrieze } from './frames'

export default {
  accent: '#c76935',
  action: <Bat s={.75} r={-15} />,
  passage: { illustration: <svg viewBox="0 0 220 65" aria-hidden="true">
    <Bat x={32} y={29} s={1.8} className="deco-passage-wing" /><Bat x={105} y={45} s={1.25} className="deco-passage-wing" /><Bat x={178} y={19} s={1.6} className="deco-passage-wing" />
  </svg>, duration: 7, reverse: true },
  emblem: <Pumpkin s={0.85} y={2} />,
  cards: [
    { start: <Web size={35} />, end: <g transform="translate(100 0) scale(-1 1)"><Web size={49} /><path d="M32 13v13" stroke="var(--deco-web)" strokeWidth="1.1" /><circle cx="32" cy="27" r="2" fill="#766091" /></g> },
    { end: <g transform="translate(100 0) scale(-1 1.16)"><Web size={42} /></g> },
    { start: <g transform="scale(1.35 .85)"><Web size={44} /></g>, end: <g transform="translate(100 0) scale(-1 1)"><Web size={28} /></g> },
  ],
  banner: {
    // Toiles tendues dans les angles hauts, chauves-souris, citrouilles posées au sol.
    pieces: [
      { at: 'top-left', box: [130, 130], height: 50, art: <WebCorner /> },
      { at: 'top-right', box: [170, 110], height: 42, art: <>
        <Mirror width={170}><WebCorner size={96} spider={false} /></Mirror>
        <Bat x={46} y={30} s={1.3} r={-12} /><Bat x={78} y={66} s={0.95} r={10} />
      </> },
      { at: 'bottom-left', box: [120, 70], height: 30, art: <>
        <Pumpkin x={38} y={48} s={1.85} /><Pumpkin x={82} y={56} s={1.25} r={8} />
      </> },
    ],
  },
  garland: { line: '#3d2b52', spacing: 30, sag: 3, item: index => <Pennant color={pick(['#f08a2c', '#6b4a9b', '#2d2433'], index)} s={0.85} /> },
  footer: lightFrieze(['#f08a2c', '#9b7cc4', '#f4c86a'], 48),
  particles: { motion: 'drift', count: 4, shape: () => <Bat s={0.9} className="deco-flutter" /> },
  logo: <Pumpkin s={0.55} />,
  // Décor des marges latérales (desktop large) : motif vertical répété le long du bord.
  sides: { tile: 260, art: <>
      <Vine tile={260} color="var(--deco-web)" width={0.8} />
      <Bat x={52} y={46} s={0.95} r={-10} /><Bat x={40} y={206} s={0.65} r={12} />
      <Pumpkin x={22} y={132} s={0.75} /><Star x={80} y={110} s={0.4} color="#f4c86a" /><Star x={74} y={236} s={0.35} color="#f4c86a" />
    </> },
} satisfies ThemeArt
