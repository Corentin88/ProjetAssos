import type { LocationBlockFields } from '../../types'
import { LocationMap } from '../content/LocationMap'
import { Field, Input, Textarea } from '../ui/form'
import { AddressSearch } from './AddressSearch'

export function LocationEditor({ id, location, error, onChange }: {
  id: string
  location: LocationBlockFields
  error?: string
  onChange: (location: LocationBlockFields) => void
}) {
  const fieldId = (key: string) => `blk-${id}-${key}`

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Titre du lieu" htmlFor={fieldId('title')} className="sm:col-span-2">
        <Input id={fieldId('title')} value={location.title} maxLength={255}
          onChange={event => onChange({ ...location, title: event.target.value })} />
      </Field>
      <Field label="Adresse" htmlFor={fieldId('address')} className="sm:col-span-2"
        hint="Recherchez une adresse française avec la Géoplateforme IGN, ou saisissez les coordonnées du lieu.">
        <Input id={fieldId('address')} value={location.address} maxLength={500} describedBy={`${fieldId('address')}-hint`}
          onChange={event => onChange({ ...location, address: event.target.value })} />
      </Field>
      <div className="sm:col-span-2">
        <AddressSearch query={location.address} focusTarget={fieldId('address')}
          onSelect={({ label, latitude, longitude }) => onChange({ ...location, address: label, latitude, longitude })} />
      </div>
      {([['latitude', 'Latitude', 90], ['longitude', 'Longitude', 180]] as const).map(([key, label, max]) => (
        <Field key={key} label={label} htmlFor={fieldId(key)} error={key === 'latitude' ? error : undefined}>
          <Input id={fieldId(key)} type="number" min={-max} max={max} step="any" value={location[key] ?? ''}
            invalid={Boolean(error)} describedBy={error ? `${fieldId('latitude')}-err` : undefined}
            onChange={event => {
              const value = event.target.valueAsNumber
              onChange({ ...location, [key]: Number.isFinite(value) ? value : null })
            }} />
        </Field>
      ))}
      <Field label="Description ou indication pratique" htmlFor={fieldId('description')} className="sm:col-span-2">
        <Textarea id={fieldId('description')} value={location.description} maxLength={4000}
          onChange={event => onChange({ ...location, description: event.target.value })} />
      </Field>
      <div className="sm:col-span-2"><LocationMap location={location} /></div>
    </div>
  )
}
