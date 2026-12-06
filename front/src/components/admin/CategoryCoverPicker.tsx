import { useState } from 'react'
import { mediaUrl } from '../../lib/assets'
import { db } from '../../lib/contentStore'
import { getMedia } from '../../lib/selectors'
import { ContentImage } from '../content/ContentImage'
import { Button } from '../ui/form'
import { MediaPicker } from './MediaPicker'

export function CategoryCoverPicker({ value, onChange, disabled }: {
  value: string | null
  onChange: (id: string | null) => void
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const media = db.medias.find(item => item.id === value) ?? getMedia(value)
  return <fieldset disabled={disabled} className="min-w-0 rounded-xl border border-line p-3">
    <legend className="px-1 font-bold">Image de couverture par défaut (facultatif)</legend>
    <p className="text-sm text-mist">Cette photo s’affiche sur les cartes des articles de la catégorie qui n’ont ni couverture ni image dans leur contenu. Elle devient publique dès que la catégorie est liée à un article publié.</p>
    {media && <ContentImage src={mediaUrl(media.file)} alt={media.alt} animated={media.animated} paused
      className="mt-3 aspect-video w-full max-w-56 rounded-lg object-cover" />}
    <p role="status" className="mt-2 break-words text-sm text-mist">
      {media?.nom ?? (value ? 'Image sélectionnée' : 'Aucune image sélectionnée')}
    </p>
    <div className="mt-3 flex flex-wrap gap-2">
      <Button size="petit" variant="secondaire" onClick={() => setOpen(true)}>
        {value ? 'Remplacer la couverture' : 'Choisir une couverture'}
      </Button>
      {value && <Button size="petit" variant="fantome" onClick={() => onChange(null)}>Retirer la couverture</Button>}
    </div>
    <MediaPicker open={open} onClose={() => setOpen(false)} selectionActive={value} type="IMAGE"
      titre="Choisir la couverture de la catégorie" onChoose={item => onChange(item.id)} />
  </fieldset>
}
