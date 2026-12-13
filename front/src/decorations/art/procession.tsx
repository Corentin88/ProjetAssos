import { Gift } from './motifs'

// Création locale d’après les attributs du cortège lorrain décrit dans l’inventaire du patrimoine culturel immatériel.
// https://pcilab-new.huma-num.fr/en/fiche-d-inventaire/fiche/443
export function SaintNicholas() {
  return <g stroke="#513848" strokeWidth="1.55" strokeLinejoin="round" strokeLinecap="round">
    <g className="deco-procession-step"><path d="M37 106v12h14v-5l-7-1v-8m19 2v12h15q2-4-4-5l-5-2v-7" fill="#62474e" /></g>
    <path d="M26 50Q39 40 56 41q24 2 28 24l-5 41q-27 12-58-1l6-41Z" fill="#f3e5c4" />
    <path d="M36 42Q22 45 19 63l-8 39q19 6 29 1l14-51 9 2 5 53q12 2 23-5L80 58Q74 44 61 43Z" fill="#a63753" />
    <path d="M33 46l-17 55m51-54 16 53M44 69l10 1m-13 12 13 1m-16 13 16 2" fill="none" stroke="#f0c77b" strokeWidth="2.1" />
    <path d="M24 58Q37 44 47 53q-7 11-17 19-9 4-14-2z" fill="#b7485c" />
    <path d="M46 63q12-9 15-1l-4 5-9 3" fill="#edb98e" />
    <path d="M55 49q-18-1-18-21 1-13 16-14 15 0 19 15l4 4-6 4q-3 15-15 12Z" fill="#f0bf99" />
    <path d="M39 31q2 12 10 5 4 3 8 .1 4 4 12 1-1 16-12 17-11-3-18-10Z" fill="#fff1d7" />
    <path d="M39 30 33 12 52 1l17 11-2 17q-13-6-28 1Z" fill="#a53557" />
    <path d="M37 24q16-6 30 0M51 6v14m-5-9h10" stroke="#f1ca83" strokeWidth="2.5" />
    <path d="M60 31h2" stroke="#503444" strokeWidth="1.7" />
    <path d="M89 106V35c0-15 20-15 20-6 0 6-7 8-8 2" fill="none" stroke="#e5b05a" strokeWidth="3.3" />
    <path d="M76 65l11-3q5 1 4 6l-12 5" fill="#edb98e" />
  </g>
}

export function Donkey() {
  return <g stroke="#55484a" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
    <path d="M19 54Q8 58 8 74" fill="none" strokeWidth="2.8" />
    <path d="M8 71q-7 5-3 11 7-1 6-9Z" fill="#51454b" />
    <g className="deco-procession-step"><path d="m27 67-5 35 4 6h8v-5l-4-5 9-30m42-4 2 40 5 4h7v-5l-6-4 4-36" fill="#766f75" /></g>
    <g className="deco-procession-step deco-procession-other-step"><path d="m34 70 6 31 5 5h8v-5l-6-3 1-27m48-6 6 34 5 4h6v-5l-7-5-2-29" fill="#9c999a" /></g>
    <path d="M21 53q8-11 30-10l28 3 8-8 3-16 12-5 12 4 3 15 9 5q9 7 0 15-9 4-20-2L96 72q-23 13-65 3-13-6-10-22Z" fill="#a9a0a0" />
    <path d="M92 25 86 8q-2-8 2-8 7 4 12 18m4 0 1-14q2-6 6-2l1 20" fill="#9d9196" />
    <path d="M89 5l7 13m12-13 1 13" fill="none" stroke="#d6a5a9" strokeWidth="1.5" />
    <path d="M110 40q9-2 19 4 3 4-2 8-9 3-18-3Z" fill="#dfc5b7" />
    <path d="M103 32h1m17 14h2" stroke="#4b4144" strokeWidth="2.6" />
    <path d="m106 42 13 13m-13-13 7-19" fill="none" stroke="#973e54" strokeWidth="2" />
    <path d="M36 42q19-8 45 2l-4 27q-23 9-43-3Z" fill="#53736d" />
    <path d="m39 60 17 7 16-4" fill="none" stroke="#e4b575" strokeWidth="2" />
    <Gift x={53} y={38} s={1.18} r={-9} color="#aa5268" /><Gift x={72} y={41} s={.91} r={13} color="#667a9a" />
  </g>
}

function Fouettard() {
  return <g stroke="#4c3e42" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
    <g className="deco-procession-step deco-procession-other-step"><path d="M25 105v12h15q4-3-7-7v-6m18-3 4 15h15q2-4-9-6l-2-9" fill="#51414a" /></g>
    <path d="M16 58Q8 52 3 59l1 34q12 8 29 6l3-36Z" fill="#997158" />
    <path d="m8 65 21 3m-21 6 21 3m-21 6 21 4m-18-25 1 26m8-24 1 29" fill="none" stroke="#d3a77c" strokeWidth="1.15" />
    <path d="M30 43q22-7 35 4l9 54q-20 13-58 6l8-40Z" fill="#474753" />
    <path d="M44 49q19 11 23 38l4 11m-34-40-8 35" fill="none" stroke="#757783" strokeWidth="1.4" />
    <path d="M29 40q-4-13 6-24 12-9 24 2 6 5 6 13l6 4-5 3q-2 14-16 16Z" fill="#e1ae88" />
    <path d="M35 32q0 11 12 9 7 6 16-1l-2 8q-8 11-22 8Z" fill="#5b4848" />
    <path d="M24 24q3-4 6-4l1-15Q45-1 57 7l5 13q11 0 13 4-19 9-51 0Z" fill="#373842" />
    <path d="M31 18q15-1 29 1" stroke="#8b5a65" strokeWidth="3.7" />
    <path d="M56 31h2m1 9 3-1" stroke="#593f45" strokeWidth="1.5" />
    <path d="M40 53q24-2 29-8l2 7-15 11-16-3 8-2Z" fill="#875860" />
    <path d="M48 66q7 13 21 12l8-5q6 0 5 6l-10 7q-20 1-28-14Z" fill="#585765" />
    <path d="M76 74q8-4 10 2l-4 6-7-1Z" fill="#dfaf90" />
    <path d="M85 107 83 65q0-6 5-6l3 2" fill="none" stroke="#ba8c64" strokeWidth="2.45" />
  </g>
}

export function Procession() {
  return <svg viewBox="0 0 372 139" aria-hidden="true">
    <path d="M7 126Q81 116 156 124t208-2q3 10-13 11H25q-18 0-18-7Z" fill="#eaf0e4" opacity=".8" />
    <g transform="translate(22 7)"><g className="deco-procession-person"><Fouettard /></g></g>
    <g transform="translate(109 18)"><g className="deco-procession-person deco-procession-other-step"><Donkey /></g></g>
    <g transform="translate(241 7)"><g className="deco-procession-person"><SaintNicholas /></g></g>
  </svg>
}
