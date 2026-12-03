import { useState } from 'react'
import { ArrowDown, ArrowUp, Paperclip, Trash2 } from 'lucide-react'
import type { ArticleDocument, Block, DocumentBlockConfig, LibraryDocument } from '../../types'
import { Alert } from '../ui/feedback'
import { Button, Field, Input, Textarea } from '../ui/form'
import { MediaPicker } from './MediaPicker'

export function DocumentBlockEditor({ block, onChange, error }: {
  block: Block; onChange: (document: DocumentBlockConfig) => void; error?: string
}) {
  const config = block.document ?? { items: [] }
  const { items } = config
  const [picker, setPicker] = useState<{ replace?: string }>()
  const field = `blk-${block.id}-documents`

  function update(mediaId: string, patch: Partial<ArticleDocument>) {
    onChange({ ...config, items: items.map(item => item.mediaId === mediaId ? { ...item, ...patch } : item) })
  }

  function move(index: number, position: number) {
    const reordered = items.slice()
    const [item] = reordered.splice(index, 1)
    reordered.splice(position, 0, item)
    onChange({ ...config, items: reordered })
  }

  function choose(documents: LibraryDocument[]) {
    const added = documents.map(({ id, nom, extension, sizeBytes }) => ({ mediaId: id, name: nom, extension, sizeBytes }))
    const replacement = added[0]
    if (picker?.replace && replacement) {
      onChange({ ...config, items: items.map(item => item.mediaId === picker.replace
        ? { ...replacement, title: item.title, description: item.description } : item) })
    } else {
      const existing = new Set(items.map(item => item.mediaId))
      onChange({ ...config, items: [...items, ...added.filter(item => !existing.has(item.mediaId))].slice(0, 10) })
    }
  }

  return <div className="grid min-w-0 gap-4">
    <p className="text-sm text-mist">La consultation et le téléchargement sont réservés aux membres dont le compte est actif.</p>
    <Field label="Titre du bloc" htmlFor={`${field}-title`}>
      <Input id={`${field}-title`} value={config.title ?? ''} maxLength={255} onChange={event => onChange({ ...config, title: event.target.value })} />
    </Field>
    <Field label="Description du bloc" htmlFor={`${field}-description`}>
      <Textarea id={`${field}-description`} value={config.description ?? ''} maxLength={4000} rows={2}
        onChange={event => onChange({ ...config, description: event.target.value })} />
    </Field>
    {items.length > 0 && <ol className="grid gap-3">
      {items.map((item, index) => {
        const id = `${field}-${item.mediaId}`
        return <li key={item.mediaId} className="grid min-w-0 gap-3 rounded-xl border border-line p-3">
          <p className="font-bold [overflow-wrap:anywhere]">{item.name} · {item.extension.toUpperCase()}</p>
          {item.blocked && <p className="text-sm text-brique">Ce document est bloqué. Remplacez-le ou retirez-le.</p>}
          <Field label="Titre personnalisé" htmlFor={`${id}-title`}>
            <Input id={`${id}-title`} maxLength={255} value={item.title ?? ''} onChange={event => update(item.mediaId, { title: event.target.value })} />
          </Field>
          <Field label="Description du document" htmlFor={`${id}-description`}>
            <Textarea id={`${id}-description`} rows={2} maxLength={1000} value={item.description ?? ''}
              onChange={event => update(item.mediaId, { description: event.target.value })} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button size="petit" variant="secondaire" disabled={index === 0} onClick={() => move(index, index - 1)} aria-label={`Monter ${item.name}`}>
              <ArrowUp className="size-4" aria-hidden="true" /> Monter
            </Button>
            <Button size="petit" variant="secondaire" disabled={index === items.length - 1} onClick={() => move(index, index + 1)} aria-label={`Descendre ${item.name}`}>
              <ArrowDown className="size-4" aria-hidden="true" /> Descendre
            </Button>
            <Button size="petit" variant="secondaire" onClick={() => setPicker({ replace: item.mediaId })}>Remplacer</Button>
            <Button size="petit" variant="blanc" onClick={() => onChange({ ...config, items: items.filter(entry => entry.mediaId !== item.mediaId) })}
              aria-label={`Retirer ${item.name}`}><Trash2 className="size-4" aria-hidden="true" /> Retirer</Button>
          </div>
        </li>
      })}
    </ol>}
    {error && <div id={`${field}-err`}><Alert kind="erreur" title="Vérifiez les documents du bloc">{error}</Alert></div>}
    <div className="flex flex-wrap items-center gap-2">
      <Button id={field} variant="secondaire" disabled={items.length >= 10} aria-describedby={error ? `${field}-err` : undefined}
        onClick={() => setPicker({})}><Paperclip className="size-4" aria-hidden="true" /> Ajouter des documents</Button>
      <p className="text-sm text-mist">{items.length} sur 10</p>
    </div>
    {picker && <MediaPicker open type="DOCUMENT" multiple limit={picker.replace ? 1 : 10 - items.length}
      excludedIds={items.map(item => item.mediaId)} titre={picker.replace ? 'Remplacer un document' : 'Ajouter des documents'}
      onChoose={choose} onClose={() => setPicker(undefined)} />}
  </div>
}
