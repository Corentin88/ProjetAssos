import type { ThemeArt } from '../art'
import { Butterfly, Chick, Egg, Flower } from './motifs'
import { pastel, pick } from './palette'
import { GrassEdge, Picture, Vine, lightFrieze } from './frames'
// « Easter Bunny With Basket », GDJ, domaine public : https://openclipart.org/detail/245213/easter-bunny-with-basket
import bunny from './easter-bunny.svg?url&no-inline'

export default {
  accent: '#779d62',
  action: <><Egg x={-3} s={.67} color="#99bed5" r={-19} /><Egg x={5} y={3} s={.47} color="#efb8ca" r={22} /></>,
  // Lapin de Pâques complet (oreilles, pattes, panier), en petits bonds de droite à gauche.
  passage: { image: bunny, duration: 13, position: 'bottom', reverse: true },
  emblem: <Egg s={0.8} y={-1} />,
  cards: [
    { end: <><path d="M43 52q8-11 15-6l6-9 5 7 11-7 6 6 6-10 8 6v13Z" fill="#78975b" stroke="#658754" strokeWidth=".55" /><Egg x={89} y={39} s={.75} color="#af90c2" r={12} /><Flower x={67} y={42} s={.46} color="#ffecbd" /></> },
    { end: <><path d="M43 52q8-11 15-6l6-9 5 7 11-7 6 6 6-10 8 6v13Z" fill="#78975b" stroke="#658754" strokeWidth=".55" /><Egg x={73} y={43} s={.64} color="#9ac8de" r={-14} /><Egg x={90} y={40} s={.76} color="#edc26c" /><Flower x={59} y={44} s={.44} color="#f6c5dc" /></> },
    { end: <><path d="M43 52q8-11 15-6l6-9 5 7 11-7 6 6 6-10 8 6v13Z" fill="#78975b" stroke="#658754" strokeWidth=".55" /><Egg x={93} y={37} s={.86} color="#e9a1b7" r={16} /><Flower x={79} y={41} s={.53} color="#fef3cf" /><Flower x={68} y={44} s={.36} color="#dcc0ea" /></> },
  ],
  banner: {
    // Guirlande d'œufs, herbe fleurie au sol, lapin et poussin dans les angles bas.
    garland: { line: '#9b8a6b', swags: 2, sag: 6, count: 5, size: 9, item: index => <g className="deco-swing">
      <path d="M0 0V3" stroke="#9b8a6b" /><Egg y={13} s={0.78} color={pick(pastel, index)} dots={pick(['#e5484d', '#3fa66b', '#4c8fe0'], index)} />
    </g> },
    pieces: [
      { at: 'bottom', box: [1000, 60], height: 13, art: <GrassEdge /> },
      { at: 'bottom-left', box: [120, 120], height: 54, art: <>
        <Picture href={bunny} x={4} y={6} width={104} height={100} />
        <Egg x={102} y={108} s={0.95} color="#f6d77a" dots="#e5484d" r={14} />
      </> },
      { at: 'bottom-right', box: [110, 70], height: 30, art: <>
        <Chick x={78} y={44} s={1.55} /><Egg x={40} y={52} s={1.05} color="#8fc6e8" r={-12} /><Egg x={22} y={58} s={0.85} color="#c9b6ec" dots="#3fa66b" r={10} />
      </> },
    ],
  },
  garland: { line: '#9b8a6b', spacing: 42, sag: 6, item: index => <g className="deco-swing">
    <path d="M0 0V2" stroke="#9b8a6b" /><Egg y={12} s={0.52} color={pick(pastel, index)} dots={pick(['#e5484d', '#3fa66b', '#4c8fe0'], index)} />
  </g> },
  footer: lightFrieze(['#8fc6e8', '#f7b6c8', '#b9e0a5', '#f6d77a'], 42),
  particles: { motion: 'drift', count: 7, shape: index => <Butterfly s={0.75} color={pick(['#f0a35e', '#8fc6e8', '#f7b6c8'], index)} accent={pick(['#7b5ea7', '#3f7cc4', '#e06d93'], index)} /> },
  // Décor des marges latérales (desktop large) : motif vertical répété le long du bord.
  sides: { tile: 250, art: <>
      <Vine tile={250} color="#6f9a55" width={1.8} />
      {[[24, 34, 30], [8, 110, -30], [24, 160, 30], [6, 226, -20]].map(([x, y, r]) => <path key={y} transform={`translate(${x} ${y}) rotate(${r})`} d="M0 0C5-5 12-5 14-1 9 2 4 3 0 0Z" fill="#7fb069" />)}
      <Egg x={40} y={70} s={0.8} color="#8fc6e8" r={12} /><Flower x={22} y={128} s={0.6} color="#f7c6d9" />
      <Egg x={44} y={200} s={0.7} color="#f6d77a" dots="#e5484d" r={-10} /><Flower x={70} y={140} s={0.45} color="#fff6d8" heart="#e9781f" />
      <Flower x={76} y={40} s={0.4} color="#c9b6ec" />
    </> },
} satisfies ThemeArt
