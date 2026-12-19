import { Galette, KingCrown, Star, gold, goldDark } from './motifs'
import { Mirror } from './frames'

const outline = '#4a3434'
const skin = '#f0c39d'
const ermine = '#fbf6ea'

/**
 * Roi ou reine de face, souriant, tendant le bras droit vers le plateau (repère 128 × 118,
 * pieds en bas). La reine reprend la même silhouette, retournée par le cortège : robe évasée,
 * longs cheveux et sans barbe.
 */
function Royal({ queen = false }: { queen?: boolean }) {
  const robe = queen ? '#3f5ea8' : '#a8323f'
  return <g stroke={outline} strokeWidth={1.4} strokeLinejoin="round" strokeLinecap="round">
    <g className="deco-procession-step"><path d="M31 104v12h12v-4l-6-1v-7m14 0v11h12q1-4-6-5v-6" fill="#5b4040" /></g>
    {queen && <path d="M30 38q-4-24 14-26 18 2 14 26l2 14q-6 4-10 0V38H38v14q-4 4-10 0Z" fill="#b0643a" />}
    <path d={queen ? 'M24 52Q44 44 64 52l14 58q-34 9-68 0Z' : 'M24 52Q44 44 64 52l8 56q-28 8-56 0Z'} fill={robe} />
    {/* Hermine : col et bande centrale mouchetés, comme un manteau de sacre. */}
    <path d="M26 54q18 10 36 0l-2 8q-16 8-32 0ZM41 62h6v46h-6Z" fill={ermine} />
    <g fill={outline} stroke="none">
      <circle cx={33} cy={58} r={0.9} /><circle cx={44} cy={62} r={0.9} /><circle cx={55} cy={58} r={0.9} />
      <circle cx={44} cy={74} r={0.9} /><circle cx={44} cy={88} r={0.9} /><circle cx={44} cy={102} r={0.9} />
    </g>
    <path d="M25 78h38" stroke={gold} strokeWidth={3} />
    <path d="M58 56q16 2 28 9l-3 6q-14-4-25-5Z" fill={robe} />
    <circle cx={89} cy={69} r={4} fill={skin} />
    <circle cx={44} cy={34} r={12} fill={skin} />
    <g fill="none" strokeWidth={1.2}>
      <path d="M38 32q2-2.4 4 0M46 32q2-2.4 4 0" />
      <path d={queen ? 'M40 39q4 3.6 8 0' : 'M41 43q3 2 6 0'} stroke={queen ? '#c4455a' : outline} />
    </g>
    <circle cx={36.5} cy={37} r={2} fill="#ec9a8a" opacity={0.7} stroke="none" />
    <circle cx={51.5} cy={37} r={2} fill="#ec9a8a" opacity={0.7} stroke="none" />
    {!queen && <>
      <path d="M33 40q2 13 11 13t11-13q-5 6-11 6t-11-6Z" fill="#9b6a45" />
      <path d="M39 40q2.5-2 5 0 2.5-2 5 0" fill="none" stroke="#9b6a45" strokeWidth={2.2} />
    </>}
    <KingCrown x={44} y={18} s={queen ? 0.8 : 0.9} />
  </g>
}

/**
 * Le roi et la reine portent ensemble la galette sur un plateau doré (repère 226 × 132). Chacun
 * rebondit à son pas et se balance légèrement, en décalé ; le cortège traverse le bas de l'écran.
 */
export function RoyalCouple() {
  return <svg viewBox="0 0 226 132" aria-hidden="true">
    <path d="M4 125Q60 118 112 123t108-1q2 8-10 9H18q-14 0-14-6Z" fill="#eaf0e4" opacity=".8" />
    <g transform="translate(-12 6)"><g className="deco-procession-person"><g className="deco-royal-sway"><Royal /></g></g></g>
    <g transform="translate(104 6)"><g className="deco-procession-person deco-procession-other-step">
      <g className="deco-royal-sway deco-royal-sway-late"><Mirror width={128}><Royal queen /></Mirror></g>
    </g></g>
    <ellipse cx={110} cy={77} rx={31} ry={6} fill={gold} stroke={goldDark} strokeWidth={1.2} />
    <Galette x={110} y={64} s={1.9} />
    <Star x={110} y={30} s={0.55} /><Star x={90} y={40} s={0.3} /><Star x={131} y={38} s={0.34} />
  </svg>
}
