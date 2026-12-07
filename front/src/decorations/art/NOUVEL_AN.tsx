import type { ThemeArt } from '../art'
import { Confetti, Star, gold, goldDark } from './motifs'
import { pick } from './palette'
import { Mirror, Serpentine, lightFrieze } from './frames'

export default {
  accent: '#bc872d',
  action: <><Star x={-2} s={.75} /><Confetti x={7} y={-5} r={-28} color="#bc8a45" /><Confetti x={6} y={6} r={20} color="#aaaaba" /></>,
  // Feux d'artifice fins sur canevas : or, argent, blanc chaud et quelques touches festives.
  passage: { duration: 9, fireworks: { colors: ['#dc9b1f', '#8f98ad', '#e0a93a', '#d9677f', '#b9902f', '#5f95d6'], sparkles: ['#fff0c9', '#f3cf6b', '#e4e7ee'] } },
  emblem: <><Star s={0.9} /><Star x={8} y={-7} s={0.4} color="#c9ced6" /></>,
  cards: [
    { end: <><path d="M37 1Q54 13 70 9T99 22m-44-11q2 11 13 11t17 9" fill="none" stroke="#dbad58" strokeWidth="2.3" strokeLinecap="round" /><Star x={81} y={13} s={.62} /><Confetti x={60} y={5} r={22} /><Confetti x={93} y={22} color="#d9d4db" /></> },
    { end: <><path d="M37 1Q54 13 70 9T99 22m-44-11q2 11 13 11t17 9" fill="none" stroke="#b9bbc9" strokeWidth="2.3" strokeLinecap="round" /><Star x={53} y={12} s={.48} /><Star x={93} y={23} s={.53} color="#dfbf72" /><Confetti x={79} y={20} r={28} /></> },
    { end: <><path d="M55 8Q79 23 90 5Q97-3 100 0m-25 16q17 19 24 11" stroke="#d6af60" strokeWidth="2" fill="none"/><Star x={75} y={5} s={.5} /><Confetti x={92} y={17} r={35} color="#d5d4e5" /></> },
  ],
  banner: {
    // Guirlande d'étoiles dorées et argentées, serpentins tombant le long des bords.
    garland: { line: goldDark, swags: 2, sag: 6, count: 5, size: 9, item: index => <g className="deco-swing">
      <path d="M0 0V4" stroke={goldDark} /><Star y={12} s={index % 2 ? 0.66 : 0.8} color={index % 2 ? '#c9ced6' : gold} />
    </g> },
    pieces: [
      { at: 'top-left', box: [80, 160], height: 64, art: <>
        <Serpentine x={10} color="#e5b354" length={150} /><Serpentine x={30} color="#c9ced6" length={104} phase={1} /><Serpentine x={50} color="#d98a9c" length={70} />
        <Confetti x={64} y={88} r={30} color="#4c8fe0" /><Confetti x={40} y={128} r={-20} color={gold} />
      </> },
      { at: 'top-right', box: [80, 160], height: 64, art: <Mirror width={80}>
        <Serpentine x={10} color="#c9ced6" length={138} phase={1} /><Serpentine x={30} color="#e5b354" length={96} /><Serpentine x={50} color="#9fc0e8" length={60} phase={1} />
        <Confetti x={60} y={104} r={20} color="#e5484d" />
      </Mirror> },
    ],
  },
  garland: { line: goldDark, spacing: 40, sag: 6, item: index => <g className="deco-swing">
    <path d="M0 0V3" stroke={goldDark} /><Star y={10} s={index % 2 ? 0.5 : 0.62} color={index % 2 ? '#c9ced6' : gold} className="deco-twinkle" />
  </g> },
  footer: lightFrieze([gold, '#c9ced6', '#e7798f'], 46),
  particles: { motion: 'fall', count: 29, mobileCount: 15, shape: index => <Confetti color={pick(['#e5484d', gold, '#4c8fe0', '#3fa66b', '#c9ced6'], index)} r={index * 37} /> },
  // Décor des marges latérales (desktop large) : motif vertical répété le long du bord.
  sides: { tile: 256, art: <>
      <Serpentine x={14} color="#e5b354" length={256} />
      <Star x={52} y={42} s={0.95} /><Star x={74} y={150} s={0.6} color="#c9ced6" /><Star x={40} y={222} s={0.5} />
      <Confetti x={44} y={100} r={30} color="#4c8fe0" /><Confetti x={92} y={210} r={-20} color="#e5484d" /><Confetti x={88} y={72} r={50} color="#3fa66b" />
    </> },
} satisfies ThemeArt
