import type { ThemeArt } from '../art'
import type { CSSProperties } from 'react'
import { Heart, Petal, RibbonBow, Rose, red } from './motifs'
import { pick } from './palette'
import { RoseCorner, Vine, lightFrieze } from './frames'
// « Blonde Cartoon Cupid », GDJ, domaine public : https://openclipart.org/detail/235645/blonde-cartoon-cupid
import cupid from './cupid.svg?url&no-inline'

export default {
  accent: '#ce4673',
  action: <><Heart x={-2} y={-2} s={.64} color="#d04c77" /><RibbonBow x={3} y={4} s={.43} color="#e78dab" /></>,
  // Cupidon traverse la fenêtre en vol ondulé, suivi de petits cœurs qui montent et pâlissent.
  passage: { duration: 12, illustration: <div className="deco-cupid">
    {[[8, 30, 0], [2, 52, -0.8], [14, 64, -1.6]].map(([x, y, delay]) => <svg key={y} viewBox="-12 -12 24 24" className="deco-cupid-heart"
      style={{ '--x': `${x}%`, '--y': `${y}%`, '--s': '14%', '--delay': `${delay}s` } as CSSProperties}><Heart color="#e5486d" /></svg>)}
    <img src={cupid} alt="" draggable={false} />
  </div> },
  emblem: <Heart s={0.95} y={-1} />,
  cards: [
    { end: <><Rose x={84} y={17} s={.95} r={23} /><Heart x={62} y={8} s={.49} color="#d86886" /></> },
    { end: <><Rose x={88} y={21} s={1.01} r={38} /><Rose x={72} y={11} s={.6} r={-19} /><Heart x={57} y={8} s={.36} color="#f0a2b9" /></> },
    { end: <><Rose x={92} y={12} s={.83} r={62} /><Heart x={78} y={20} s={.62} color="#d64c75" /><Petal x={67} y={5} s={.7} r={-24} /></> },
  ],
  banner: {
    // Rosier grimpant dans l'angle haut, petits cœurs et ruban dans l'angle opposé.
    pieces: [
      { at: 'top-left', box: [190, 150], height: 56, art: <RoseCorner /> },
      { at: 'bottom-right', box: [120, 90], height: 36, art: <>
        <Heart x={92} y={60} s={1.7} r={10} color="#d6385f" /><Heart x={62} y={74} s={1.05} r={-12} color="#f07aa0" />
        <Heart x={104} y={22} s={0.8} r={16} color="#f3a0b8" /><RibbonBow x={30} y={80} s={1.25} color="#c9506f" />
        <Petal x={48} y={40} s={0.9} r={40} color="#e5486d" />
      </> },
    ],
  },
  garland: { line: '#d36b8a', spacing: 44, sag: 7, item: index => <g className="deco-swing">
    <path d="M0 0V3" stroke="#d36b8a" /><Heart y={11} s={0.62} color={index % 2 ? '#f07aa0' : red} />
  </g> },
  footer: lightFrieze(['#f07aa0', '#f3c2cf', '#d6385f'], 44, 'petal'),
  particles: { motion: 'rise', count: 23, mobileCount: 12, shape: index => index % 3 ? <Petal s={0.8} r={index * 30} color={pick(['#f6b3c6', '#e5486d'], index)} /> : <Heart s={0.55} color="#f07aa0" /> },
  // Décor des marges latérales (desktop large) : motif vertical répété le long du bord.
  sides: { tile: 250, art: <>
      <Vine tile={250} color="#d36b8a" width={1.4} />
      <path d="M26 60q14-6 18 4t-8 10" fill="none" stroke="#e79ab0" strokeWidth={1.2} strokeLinecap="round" />
      <Heart x={30} y={44} s={0.8} color="#e5486d" /><Heart x={64} y={128} s={0.55} color="#f07aa0" />
      <Petal x={44} y={188} s={0.8} r={30} color="#f3a0b8" /><Heart x={10} y={150} s={0.6} color="#d6385f" />
      <Petal x={84} y={60} s={0.6} r={-40} color="#e5486d" /><Heart x={80} y={226} s={0.45} color="#f3a0b8" />
    </> },
} satisfies ThemeArt
