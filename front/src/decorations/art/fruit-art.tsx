type FruitPosition = { x?: number; y?: number; s?: number; r?: number }
const at = (x: number, y: number, s: number, r: number) => `translate(${x} ${y}) rotate(${r}) scale(${s})`

// Strawberry Fruit, SVG Repo, CC0 1.0. Palette adaptée, styles et métadonnées retirés.
// https://www.svgrepo.com/svg/268913/strawberry-fruit
export function Strawberry({ x = 0, y = 0, s = 1, r = 0 }: FruitPosition) {
  return <g transform={at(x, y, s, r)}>
    <g transform="translate(-11 -11) scale(.043)">
      <path fill="#e35460" d="M440.404,262.771c-7.471,36.77-24.074,77.302-48.013,117.227C353.468,444.886,291.819,512,256,512  s-97.468-67.114-136.38-132.002c-23.939-39.915-40.552-80.457-48.024-117.227c-9.258-45.558-4.984-85.473,12.706-118.617  l6.29-11.776l12.622,4.336c54.073,18.568,94.407,20.501,116.632,5.59c16.468-11.055,19.926-29.863,20.522-40.093h31.284  c0.596,10.23,4.054,29.027,20.522,40.082c22.225,14.911,62.548,12.978,116.611-5.58l12.622-4.336l6.29,11.776  C445.388,177.298,449.661,217.203,440.404,262.771z" />
      <path fill="#a52f46" d="M440.404,262.771c-7.471,36.77-24.074,77.302-48.013,117.227C353.468,444.886,291.819,512,256,512  V102.212h15.653c0.596,10.23,4.054,29.027,20.522,40.082c22.225,14.911,62.548,12.978,116.611-5.58l12.622-4.336l6.29,11.776  C445.388,177.298,449.661,217.203,440.404,262.771z" />
      <rect x="130.967" y="235.457" fill="#ffe1a0" width="26.498" height="26.497" />
      <rect x="205.49" y="235.457" fill="#ffe1a0" width="26.498" height="26.497" />
      <rect x="280.012" y="235.457" fill="#f7b976" width="26.497" height="26.497" />
      <rect x="170.235" y="290.022" fill="#ffe1a0" width="26.497" height="26.497" />
      <rect x="244.757" y="290.022" fill="#ffe1a0" width="26.497" height="26.497" />
      <rect x="319.279" y="290.022" fill="#f7b976" width="26.497" height="26.497" />
      <rect x="207.496" y="345.778" fill="#ffe1a0" width="26.498" height="26.498" />
      <rect x="282.018" y="345.778" fill="#f7b976" width="26.498" height="26.498" />
      <rect x="244.757" y="396.016" fill="#ffe1a0" width="26.497" height="26.498" />
      <rect x="256" y="290.022" fill="#f7b976" width="15.256" height="26.497" />
      <rect x="256" y="396.016" fill="#f7b976" width="15.256" height="26.498" />
      <rect x="354.534" y="235.457" fill="#f7b976" width="26.498" height="26.497" />
      <path fill="#639b63" d="M463.088,149.4l-19.54,7.805c-8.359,3.344-16.635,6.416-24.597,9.153  c-33.28,11.431-62.307,17.147-86.873,17.147c-23.113,0-42.287-5.057-57.375-15.182c-7.889-5.287-13.981-11.473-18.704-17.983  c-4.712,6.51-10.815,12.706-18.704,17.993c-15.078,10.125-34.262,15.182-57.375,15.182c-24.576,0-53.603-5.716-86.894-17.157  c-7.973-2.727-16.238-5.81-24.576-9.143l-19.54-7.805l13.072-16.488c53.29-67.166,102.066-98.513,144.98-93.153  c13.479,1.682,24.597,6.75,33.552,13.009V0h31.347v52.59c9.112-6.322,20.417-11.421,34.116-12.946  c42.684-4.775,91.157,26.603,144.039,93.268L463.088,149.4z" />
      <path fill="#3e7953" d="M463.088,149.4l-19.54,7.805c-8.359,3.344-16.635,6.416-24.597,9.153  c-33.28,11.431-62.307,17.147-86.873,17.147c-23.113,0-42.287-5.057-57.375-15.182c-7.889-5.287-13.981-11.473-18.704-17.983V0  h15.862v52.59c9.112-6.322,20.417-11.421,34.116-12.946c42.684-4.775,91.157,26.603,144.039,93.268L463.088,149.4z" />
    </g>
  </g>
}

const drupelets = [[-4,-6],[2,-7],[6,-4],[-7,-1],[-2,-1],[3,0],[7,2],[-5,4],[0,4],[4,6],[-2,8],[1,9]]

export function Raspberry({ x = 0, y = 0, s = 1, r = 0 }: FruitPosition) {
  return <g transform={at(x, y, s, r)}>
    <path d="M-1-6Q-8-7-8-3Q-9 5-2 10Q2 12 7 6Q10 1 7-5Q4-8-1-6Z" fill="#99324f" />
    {drupelets.map(([cx, cy], index) => <g key={index}>
      <circle cx={cx} cy={cy} r="3.15" fill={index % 3 ? '#c94b68' : '#dd637b'} stroke="#a53857" strokeWidth=".45" />
      <path d={`M${cx - 1.6} ${cy - .8}q.5-1.25 1.85-1.2`} fill="none" stroke="#f591a0" strokeWidth=".65" strokeLinecap="round" />
    </g>)}
    <path d="M-6-7l5 1-1-4 3 2 4-2-1 4 2 1z" fill="#548464" />
  </g>
}

export function Blueberry({ x = 0, y = 0, s = 1, r = 0 }: FruitPosition) {
  return <g transform={at(x, y, s, r)}>
    <path d="M-8-2Q-8-8-1-8Q8-8 9 0Q9 7 2 8Q-8 8-8-2Z" fill="#465a87" stroke="#37436c" strokeWidth=".58" />
    <path d="M-6-2Q-6-6 0-7L5-4Q1-2-2 3Z" fill="#7388b0" />
    <path d="m1-5 2 1 2-1 .4 2 1.8 1.1-2.3.8-.5 2-1.6-1.5-2.2.3.7-2Z" fill="#303c60" />
    <circle cx="-3.3" cy="-2.7" r=".75" fill="#b5bfdc" />
  </g>
}

export function Mirabelle({ x = 0, y = 0, s = 1, r = 0 }: FruitPosition) {
  return <g transform={at(x, y, s, r)}>
    <path d="M-7 0Q-7-6-2-7Q5-9 8-3Q10 4 5 8Q-4 12-7 4Z" fill="#f3bf51" stroke="#aa7037" strokeWidth=".75" />
    <path d="M2-6Q10-4 7 4Q5 7 2 8Z" fill="#e2933c" />
    <path d="M-1-7q1-3 6-4M2-6q1-6 8-5-3 5-8 5Z" fill="#699464" stroke="#537d54" strokeWidth=".7" />
    <path d="M-5-1q.3-3 2.5-3.8" stroke="#ffe6a3" strokeWidth="1.25" fill="none" strokeLinecap="round" />
    <circle cx="4.3" cy="3.2" r=".8" fill="#ca7846" />
  </g>
}

const berryArrangements = {
  strawberry: <><Strawberry x={-15} y={-3} s={.9} r={-32} /><Strawberry x={1} y={-8} s={1.12} r={10} /><Strawberry x={16} y={-3} s={.96} r={36} /><Strawberry x={1} y={3} s={.98} r={-8} /></>,
  raspberry: <><Raspberry x={-16} y={-3} s={.92} r={-18} /><Raspberry x={-4} y={-9} s={1.15} /><Raspberry x={11} y={-9} s={1.01} r={10} /><Raspberry x={17} y={1} s={.91} /><Raspberry x={1} y={3} s={1.05} /></>,
  blueberry: <><Blueberry x={-18} y={-2} /><Blueberry x={-9} y={-8} s={1.05} /><Blueberry x={6} y={-8} /><Blueberry x={19} y={-2} /><Blueberry x={-5} y={4} /><Blueberry x={9} y={4} s={.94} /></>,
  mirabelle: <><Mirabelle x={-15} y={-4} s={1.1} r={-24} /><Mirabelle x={-1} y={-8} s={1.11} /><Mirabelle x={15} y={-5} s={1.04} r={22} /><Mirabelle x={-3} y={4} s={1.07} r={-30} /><Mirabelle x={12} y={4} s={.95} r={12} /></>,
}

export function Tartlet({ x = 0, y = 0, s = 1, r = 0, fruit }: FruitPosition & { fruit: keyof typeof berryArrangements }) {
  return <g transform={at(x, y, s, r)} strokeLinejoin="round">
    <ellipse cx="1" cy="22" rx="33" ry="5.6" fill="#4a2d21" opacity=".22" />
    <path d="M-34-4Q-33 10-28 16C-17 26 16 26 28 16Q34 10 34-4Z" fill="#c28953" stroke="#774a2d" strokeWidth="1.2" />
    <path d="M-32 1q4 14 7 16m-1-13 6 16m0-14 5 16m1-14 4 15m3-14 2 15m5-15v15m7-15-2 15m9-16-3 15m9-16-4 14m11-17-6 14m10-17-4 14"
      fill="none" stroke="#edb879" strokeWidth="2.7" strokeLinecap="round" />
    <path d="M-34-4q-3-4 2-7q1-5 7-5q3-5 10-4q6-4 14-2q8-2 15 1q7-1 12 4q6 0 7 5q5 3 1 8q-2 5-8 6q-4 5-12 5Q7 10 0 8Q-8 10-15 7q-8 0-12-5q-5-1-7-6Z" fill="#efbb77" stroke="#91572e" strokeWidth="1.15" />
    <ellipse cy="-6" rx="28" ry="10.8" fill="#f7d796" stroke="#b97642" strokeWidth=".85" />
    <path d="M-26-4q7 9 26 9t26-9" fill="#e8aa66" opacity=".75" />
    {berryArrangements[fruit]}
    <path d="M-28 4Q-11 13 14 8M-30-10l4-3m50 0 4 3" fill="none" stroke="#ffdfa1" strokeWidth="1.7" strokeLinecap="round" />
  </g>
}
