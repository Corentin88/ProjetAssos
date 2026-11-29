import { Field } from '../ui/form'

export function DurationField({ id, label, hint, min, max, value, onChange }: {
  id: string
  label: string
  hint: string
  min: number
  max: number
  value: number
  onChange: (seconds: number) => void
}) {
  return (
    <Field label={label} htmlFor={id} hint={hint}>
      <div className="flex flex-wrap items-center gap-x-4">
        <input id={id} type="range" min={min} max={max} step={1} value={value}
          aria-describedby={`${id}-hint`} aria-valuetext={`${value} secondes`}
          className="min-h-11 w-full max-w-xs accent-forest" onChange={event => onChange(event.target.valueAsNumber)} />
        <span aria-hidden="true" className="font-bold text-forest">{value} secondes</span>
      </div>
    </Field>
  )
}
