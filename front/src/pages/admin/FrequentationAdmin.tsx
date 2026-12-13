import { useState } from 'react'
import { Alert } from '../../components/ui/feedback'
import { Button, FilterField, Select } from '../../components/ui/form'
import { useResource } from '../../lib/community'
import { formatNombre } from '../../lib/format'

const pages = { HOME: 'Accueil', NEWS: 'Actualités', ASSOCIATION: 'L’association', CONTACT: 'Contact', ARTICLE: 'Articles (ensemble)' }
const dateLabel = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeZone: 'UTC' })
type Groupe = 'jour' | 'semaine' | 'mois'
type Totaux = { pageViews: number; visits: number }
type Point = Totaux & { day: string }
type Report = {
  totals: Totaux
  series: Point[]
  pages: { page: keyof typeof pages; pageViews: number }[]
  articles: { id: string; title: string; pageViews: number }[]
}

function regrouper(serie: Point[], groupe: Groupe) {
  if (groupe === 'jour') return serie
  const groupes = new Map<string, Point>()
  for (const point of serie) {
    const date = new Date(point.day)
    if (groupe === 'mois') date.setUTCDate(1)
    else date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7)
    const cle = date.toISOString().slice(0, 10)
    const total = groupes.get(cle) ?? { day: point.day, pageViews: 0, visits: 0 }
    total.pageViews += point.pageViews
    total.visits += point.visits
    groupes.set(cle, total)
  }
  return [...groupes.values()]
}

function Courbe({ points }: { points: Point[] }) {
  const maximum = Math.max(1, ...points.flatMap(point => [point.pageViews, point.visits]))
  const x = (index: number) => points.length === 1 ? 300 : 12 + index / (points.length - 1) * 576
  const y = (value: number) => 148 - value / maximum * 136
  const courbes = [
    { cle: 'pageViews', label: 'Pages vues', color: 'text-forest' },
    { cle: 'visits', label: 'Visites commencées', color: 'text-brique' },
  ] as const
  return (
    <figure className="min-w-0">
      <figcaption className="font-bold text-forest">Évolution de la fréquentation</figcaption>
      <ul className="mt-2 flex flex-wrap gap-x-4 text-sm">
        {courbes.map(({ cle, label, color }) =>
          <li key={cle} className={color}>{label}{cle === 'visits' ? ' (pointillés)' : ''}</li>)}
      </ul>
      <svg className="mt-2 h-auto w-full" viewBox="0 0 600 160" aria-hidden="true">
        <line x1="12" y1="148" x2="588" y2="148" className="stroke-line" />
        {courbes.map(({ cle, color }) => (
          <g key={cle} className={color}>
            <polyline points={points.map((point, index) => `${x(index)},${y(point[cle])}`).join(' ')}
              fill="none" stroke="currentColor" strokeWidth="3" strokeDasharray={cle === 'visits' ? '6 5' : undefined} />
            {points.length === 1 && <circle cx={x(0)} cy={y(points[0][cle])} r="4" fill="currentColor" />}
          </g>
        ))}
      </svg>
      <div className="mt-1 flex flex-wrap justify-between gap-x-4 text-sm text-mist" aria-hidden="true">
        <span>{dateLabel.format(new Date(points[0].day))}</span>
        {points.length > 1 && <span>{dateLabel.format(new Date(points[points.length - 1].day))}</span>}
      </div>
      <details className="mt-2">
        <summary className="cursor-pointer font-bold text-forest">Voir les valeurs par période</summary>
        <table className="mt-2 w-full text-left text-sm">
          <caption className="sr-only">Pages vues et visites pendant la période sélectionnée</caption>
          <thead><tr className="border-b border-line">
            <th scope="col" className="p-2">Début</th>
            <th scope="col" className="p-2">Pages vues</th>
            <th scope="col" className="p-2">Visites</th>
          </tr></thead>
          <tbody>{points.map(point => <tr className="border-b border-line" key={point.day}>
            <th scope="row" className="p-2">{dateLabel.format(new Date(point.day))}</th>
            <td className="p-2">{formatNombre(point.pageViews)}</td>
            <td className="p-2">{formatNombre(point.visits)}</td>
          </tr>)}</tbody>
        </table>
      </details>
    </figure>
  )
}

function Classement({ titre, items }: {
  titre: string
  items: { id: string; label: string; pageViews: number }[]
}) {
  return (
    <div className="min-w-0">
      <h3 className="font-bold text-forest">{titre}</h3>
      {items.length ? <ol className="mt-2 list-decimal space-y-2 pl-6">
        {items.map(item => <li key={item.id} className="rounded-lg bg-sand px-3 py-2 [overflow-wrap:anywhere]">
          {item.label} · {formatNombre(item.pageViews)} {item.pageViews === 1 ? 'vue' : 'vues'}
        </li>)}
      </ol> : <p className="mt-2 text-mist">Aucune consultation sur cette période.</p>}
    </div>
  )
}

export function FrequentationAdmin() {
  const [jours, setJours] = useState('30')
  const [groupe, setGroupe] = useState<Groupe>('jour')
  const { data, error, refresh } = useResource<Report>(`/admin/traffic?days=${jours}`, true)
  return (
    <section aria-labelledby="titre-frequentation" className="mt-8 space-y-5 rounded-2xl border border-line bg-white p-4 sm:p-6">
      <h2 id="titre-frequentation" className="text-xl text-forest">Fréquentation</h2>
      <p className="text-mist">Vues des pages publiques après accord. Une visite commence à la première vue dans un onglet ou après 30 minutes sans nouvelle vue. Un même lecteur peut effectuer plusieurs visites.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <FilterField label="Période" htmlFor="traffic-period">
          <Select id="traffic-period" value={jours} onChange={event => setJours(event.target.value)}>
            <option value="7">7 derniers jours</option>
            <option value="30">30 derniers jours</option>
            <option value="90">90 derniers jours</option>
          </Select>
        </FilterField>
        <FilterField label="Regrouper par" htmlFor="traffic-group">
          <Select id="traffic-group" value={groupe} onChange={event => setGroupe(event.target.value as Groupe)}>
            <option value="jour">Jour</option>
            <option value="semaine">Semaine</option>
            <option value="mois">Mois</option>
          </Select>
        </FilterField>
      </div>
      {error ? <Alert kind="erreur" title="Fréquentation indisponible">
        <p>{error}</p>
        <Button variant="secondaire" size="petit" className="mt-2" onClick={() => void refresh()}>Réessayer</Button>
      </Alert> : !data ? <p role="status">Chargement de la fréquentation…</p> : <>
        <dl className="grid grid-cols-2 gap-2 sm:gap-4">
          <div className="min-w-0 rounded-xl bg-sand p-3 sm:p-4">
            <dt>Pages vues</dt><dd className="text-2xl font-bold [overflow-wrap:anywhere]">{formatNombre(data.totals.pageViews)}</dd>
          </div>
          <div className="min-w-0 rounded-xl bg-sand p-3 sm:p-4">
            <dt>Visites</dt><dd className="text-2xl font-bold [overflow-wrap:anywhere]">{formatNombre(data.totals.visits)}</dd>
          </div>
        </dl>
        {data.totals.pageViews > 0 ? <Courbe points={regrouper(data.series, groupe)} />
          : <p role="status" className="text-mist">Aucune vue enregistrée sur cette période. Les compteurs démarrent avec les premières consultations consenties.</p>}
        <div className="grid gap-6 md:grid-cols-2">
          <Classement titre="Pages les plus consultées"
            items={data.pages.map(row => ({ id: row.page, label: pages[row.page], pageViews: row.pageViews }))} />
          <Classement titre="Articles les plus consultés" items={data.articles.map(row => ({ ...row, label: row.title }))} />
        </div>
      </>}
    </section>
  )
}
