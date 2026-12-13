import type { ThemeArt } from '../art'
import { BlossomBranch, Butterfly, Flower, Petal } from './motifs'
import { pick } from './palette'
import { BlossomCorner, GrassEdge, Mirror, lightFrieze } from './frames'

export default {
  accent: '#8f9b5b',
  action: <Flower s={.79} color="#efb4c8" heart="#b66d81" />,
  passage: { illustration: <svg viewBox="0 0 190 75" aria-hidden="true"><Butterfly x={45} y={44} s={1.65} color="#edac99" /><Butterfly x={102} y={25} s={1.24} color="#b8a5d9" /><Butterfly x={154} y={40} s={1.51} color="#eaca91" /></svg>, duration: 11 },
  emblem: <Flower s={0.95} color="#f7b6c8" heart="#e06d93" />,
  cards: [
    { end: <BlossomBranch x={101} y={-2} length={65} r={153} /> },
    { end: <><BlossomBranch x={101} y={5} length={58} r={176} /><Flower x={78} y={10} s={.52} color="#e1c4ef" /></> },
    { end: <><BlossomBranch x={101} y={-4} length={54} r={133} /><Petal x={67} y={22} s={.66} r={51} /></> },
  ],
  banner: {
    // Rameaux fleuris le long du bord haut, herbe fleurie au sol.
    pieces: [
      { at: 'top-left', box: [220, 90], height: 40, art: <BlossomCorner /> },
      { at: 'top-right', box: [220, 90], height: 30, wide: true, art: <Mirror width={220}><BlossomBranch x={-4} y={8} length={160} r={-2} s={0.9} /></Mirror> },
      { at: 'bottom', box: [1000, 60], height: 11, art: <GrassEdge flowers={['#fff6d8', '#f7c6d9', '#f4a7bd', '#c9b6ec']} /> },
    ],
  },
  garland: { line: '#6f8f63', spacing: 34, sag: 5, item: index => <Flower y={4} s={0.62} color={pick(['#f7b6c8', '#fff', '#f7d046', '#c9b6ec'], index)} heart={index % 4 === 2 ? '#e9781f' : '#e06d93'} /> },
  footer: lightFrieze(['#f7c3d2', '#fde4ec', '#f4a7bd'], 42, 'petal'),
  particles: { motion: 'fall', count: 24, mobileCount: 13, shape: index => index % 5 ? <Petal s={0.7} r={index * 30} color={pick(['#f7c3d2', '#f4a7bd', '#fde4ec'], index)} /> : <Butterfly s={0.6} /> },
  // Décor des marges latérales (desktop large) : motif vertical répété le long du bord.
  sides: { tile: 260, art: <>
      <BlossomBranch x={6} y={-2} length={120} r={78} s={0.9} />
      <BlossomBranch x={4} y={128} length={110} r={72} s={0.8} />
      <Butterfly x={70} y={96} s={0.7} color="#edac99" accent="#9a76c4" />
      <Petal x={60} y={210} s={0.7} r={40} color="#f7c3d2" /><Petal x={86} y={30} s={0.55} r={-20} color="#f4a7bd" />
    </> },
} satisfies ThemeArt
