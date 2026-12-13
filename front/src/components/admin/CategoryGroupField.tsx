import { useId } from 'react'
import type { CategoryNavigationGroup } from '../../types'
import { categoryGroupLabels, categoryGroups } from '../../lib/categoryOrganization'
import { Field, Select } from '../ui/form'

export function CategoryGroupField({ value, onChange, disabled }: {
  value: CategoryNavigationGroup
  onChange: (group: CategoryNavigationGroup) => void
  disabled?: boolean
}) {
  const id = useId()
  return <Field label="Emplacement" htmlFor={id} className="min-w-0" showOptional={false}>
    <Select id={id} value={value} disabled={disabled}
      onChange={event => onChange(event.target.value as CategoryNavigationGroup)}>
      {categoryGroups.map(group => <option key={group} value={group}>
        {group === 'INDEPENDENT' ? 'Indépendante' : categoryGroupLabels[group]}
      </option>)}
    </Select>
  </Field>
}
