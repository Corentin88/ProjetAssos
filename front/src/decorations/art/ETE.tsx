import type { ThemeArt } from '../art'
import { Bee, Flower, Sun, Sunflower } from './motifs'
import { GrassEdge, Vine, lightFrieze } from './frames'

export default {
  accent: '#cc922d',
  action: <Sunflower s={.54} />,
  passage: { illustration: <svg viewBox="0 0 180 72" aria-hidden="true"><Bee x={46} y={45} s={1.59} r={-15} /><Bee x={95} y={23} s={1.2} r={-10} /><Bee x={142} y={40} s={1.33} r={-15} /></svg>, duration: 10 },
  emblem: <Sun s={0.55} />,
  cards: [
    { end: <><Sunflower x={84} y={15} s={.61} stem={16} r={25} /><Flower x={65} y={12} s={.49} color="#fff4d2" /></> },
    { end: <><Flower x={87} y={11} s={.88} color="#ffedbf" heart="#d59037" /><Sun x={68} y={5} s={.26} /><Flower x={98} y={23} s={.41} color="#f7cf72" /></> },
    { end: <><Sunflower x={91} y={10} s={.68} stem={9} r={-22} /><Sunflower x={70} y={17} s={.43} stem={9} r={18} /></> },
  ],
  banner: {
    // Soleil levé dans l'angle haut, tournesols montant du bord bas, abeilles.
    pieces: [
      { at: 'top-right', box: [110, 110], height: 46, art: <Sun x={110} y={0} s={3.8} /> },
      { at: 'bottom', box: [1000, 60], height: 9, art: <GrassEdge flowers={['#f7d046', '#fff6d8']} /> },
      { at: 'bottom-left', box: [130, 160], height: 72, art: <>
        <Sunflower x={40} y={46} s={1.45} r={-8} stem={110} /><Sunflower x={88} y={84} s={1.1} r={10} stem={80} />
        <Bee x={104} y={34} s={1.05} r={-12} />
      </> },
    ],
  },
  garland: { line: '#c9962c', spacing: 54, sag: 6, item: index => index % 2
    ? <g className="deco-swing"><path d="M0 0V3" stroke="#c9962c" /><Sunflower y={12} s={0.38} /></g>
    : <g className="deco-swing"><path d="M0 0V3" stroke="#c9962c" /><circle cy={10} r={5} fill="#f6b628" /></g> },
  footer: lightFrieze(['#f4c430', '#f9d77e', '#e9781f'], 46),
  particles: { motion: 'twinkle', count: 12, shape: index => <circle r={index % 3 ? 3 : 4.5} fill="var(--deco-light)" /> },
  // Décor des marges latérales (desktop large) : motif vertical répété le long du bord.
  sides: { tile: 260, art: <>
      <Vine tile={260} color="#5d8f37" width={2} />
      <Sunflower x={30} y={58} s={0.7} /><Bee x={66} y={140} s={0.75} r={-12} />
      <Flower x={8} y={190} s={0.55} color="#f7d046" heart="#e9781f" />
      {[[84, 40], [50, 220], [90, 196]].map(([cx, cy]) => <circle key={cx} cx={cx} cy={cy} r={2} fill="var(--deco-light)" />)}
    </> },
} satisfies ThemeArt
