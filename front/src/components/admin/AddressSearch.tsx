import { useState } from 'react'
import { Search } from 'lucide-react'
import { protectedRequest } from '../../lib/auth'
import { Button } from '../ui/form'

type AddressMatch = {
  label: string
  address: string | null
  postalCode: string | null
  city: string | null
  latitude: number
  longitude: number
}

export function AddressSearch({ query, onSelect, focusTarget }: {
  query: string
  onSelect: (match: AddressMatch) => void
  focusTarget: string
}) {
  const [loading, setLoading] = useState(false)
  const [search, setSearch] = useState<{ query: string; results?: AddressMatch[]; error?: string }>()
  const current = search?.query === query ? search : undefined

  async function findAddress() {
    setSearch(undefined)
    setLoading(true)
    try {
      const results = await protectedRequest<AddressMatch[]>('/admin/content/locations/search', 'POST', { address: query })
      setSearch({ query, results })
    } catch {
      setSearch({ query, error: 'Recherche indisponible. Réessayez ou saisissez les coordonnées.' })
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="grid gap-2">
      <Button className="justify-self-start" size="petit" variant="secondaire" disabled={loading || query.trim().length < 3}
        onClick={() => void findAddress()}>
        <Search aria-hidden="true" className="h-4 w-4" />
        {loading ? 'Recherche en cours…' : 'Rechercher l’adresse'}
      </Button>
      {current?.error && <p role="alert">{current.error}</p>}
      {current?.results?.length === 0 && <p role="status">Adresse introuvable. Précisez-la ou saisissez les coordonnées.</p>}
      {!!current?.results?.length && (
        <ul aria-label="Adresses trouvées" className="grid gap-2">
          {current.results.map(match => (
            <li key={`${match.label}-${match.latitude}-${match.longitude}`}>
              <Button size="petit" variant="secondaire" className="whitespace-normal text-left" onClick={() => {
                onSelect(match)
                setSearch(undefined)
                document.getElementById(focusTarget)?.focus()
              }}>{match.label}</Button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm text-mist">Recherche d’adresses françaises par la Géoplateforme IGN (Base Adresse Nationale).</p>
    </div>
  )
}
