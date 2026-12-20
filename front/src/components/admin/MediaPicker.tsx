import { useId, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import type { LibraryDocument, LibraryImage, LibraryItem } from '../../types'
import { rememberMedia } from '../../lib/contentStore'
import { Modal } from '../ui/overlay'
import { Button } from '../ui/form'
import { MediaLibrary, useMediaLibrary } from './MediaLibrary'
import type { LibraryType } from './MediaLibrary'
import { MediaImport } from './MediaImport'
import { authErrorMessage } from '../../lib/auth'
import { preparePdfVisual } from '../../lib/content'
import { Alert } from '../ui/feedback'

type Multiple = { multiple: true; limit: number; excludedIds: string[] }
type PickerSelection = { type?: LibraryType; onChoose: (media: LibraryItem) => void; multiple?: false }
  | (Multiple & { type?: 'IMAGE' | 'VISUAL'; onChoose: (images: LibraryImage[]) => void })
  | (Multiple & { type: 'DOCUMENT'; onChoose: (documents: LibraryDocument[]) => void })

type Options = {
  open: boolean
  onClose: () => void
  titre?: string
  selectionActive?: string | null
  /** Média exclu des résultats (remplacement d'une image par une autre). */
  excludeId?: string
  /** false : médiathèque seule, sans onglet d'import (choix d'une image existante). */
  importable?: boolean
} & PickerSelection

type Tab = 'library' | 'import'

/**
 * Sélecteur partagé par les couvertures, les catégories et les blocs (images, PDF, documents, GPX).
 * Une seule fenêtre à deux onglets : « Médiathèque » pour choisir un média existant, « Importer » pour en
 * ajouter sans quitter le sélecteur. La sélection et le dossier ouvert sont communs aux deux onglets ;
 * rien n'est associé au bloc avant la confirmation, et un fichier importé reste dans la médiathèque
 * même si la sélection est ensuite annulée.
 */
export function MediaPicker(props: Options) {
  return props.open ? createPortal(<PickerContent {...props} />, document.body) : null
}

function PickerContent(props: Options) {
  const { onClose, selectionActive, titre = 'Choisir une image', type = 'IMAGE' } = props
  const id = useId()
  const library = useMediaLibrary(type, true, props.excludeId)
  const [tab, setTab] = useState<Tab>('library')
  const [choices, setChoices] = useState<LibraryItem[]>([])
  const [importing, setImporting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const selected = new Set(choices.map(item => item.id))
  const remaining = props.multiple ? props.limit - choices.length : 1
  const locked = busy || importing

  function compatible(item: LibraryItem) {
    if (item.id === props.excludeId) return false
    if (type === 'DOCUMENT') return item.type === 'DOCUMENT' && !item.blocked
    if (type === 'VISUAL') return item.type === 'IMAGE' || item.type === 'PDF'
    return item.type === type
  }

  /** Clic dans la médiathèque : sélection unique remplacée, ou ajout/retrait dans la limite du bloc. */
  function toggle(item: LibraryItem) {
    if (locked || !compatible(item)) return
    setError('')
    if (!props.multiple) {
      setChoices([item])
      return
    }
    if (props.excludedIds.includes(item.id)) return
    setChoices(current => current.some(choice => choice.id === item.id) ? current.filter(choice => choice.id !== item.id)
      : current.length < props.limit ? [...current, item] : current)
  }

  /** Fichier importé : ajouté à la sélection (jamais retiré), dans la limite du bloc. */
  function addImported(item: LibraryItem) {
    if (!compatible(item)) return
    setChoices(current => !props.multiple ? [item]
      : current.some(choice => choice.id === item.id) || current.length >= props.limit ? current : [...current, item])
  }

  async function confirm() {
    setBusy(true)
    setError('')
    try {
      const items: LibraryItem[] = []
      for (const item of choices) {
        if (type === 'VISUAL' && item.type === 'PDF') {
          const preview = await preparePdfVisual(item.id)
          items.push({ ...preview, type: 'IMAGE', folderId: item.folderId, thumbnail: preview.file })
        } else items.push(item)
      }
      const images = items.filter((item): item is LibraryImage => item.type === 'IMAGE')
      images.forEach(rememberMedia)
      if (props.multiple && props.type === 'DOCUMENT') props.onChoose(items.filter((item): item is LibraryDocument => item.type === 'DOCUMENT'))
      else if (props.multiple) props.onChoose(images)
      else if (items[0]) props.onChoose(items[0])
      onClose()
    } catch (reason) {
      setError(authErrorMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  // Onglets au clavier (motif ARIA) : les flèches passent d'un onglet à l'autre.
  function onTabKey(event: KeyboardEvent) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const next = tab === 'library' ? 'import' : 'library'
    setTab(next)
    document.getElementById(`${id}-${next}-tab`)?.focus()
  }

  const tabClass = (value: Tab) => `min-h-11 border-b-4 px-4 font-bold ${tab === value ? 'border-forest text-forest' : 'border-transparent text-mist hover:text-bark'}`
  const count = choices.length
  const confirmLabel = busy ? 'Préparation…' : props.multiple ? `Ajouter (${count})` : 'Choisir'

  return <Modal open onClose={onClose} title={titre} size="wide" preventClose={locked} footer={<>
    <p className="mr-auto min-w-0 text-sm [overflow-wrap:anywhere]" role="status">
      {!count ? 'Aucun média sélectionné'
        : props.multiple ? `${count} média${count > 1 ? 's' : ''} sélectionné${count > 1 ? 's' : ''} sur ${props.limit} possible${props.limit > 1 ? 's' : ''}`
          : `Sélection : ${choices[0].nom}`}
    </p>
    <Button variant="blanc" onClick={onClose} disabled={locked}>Annuler</Button>
    <Button disabled={locked || !count} onClick={() => void confirm()}>{confirmLabel}</Button>
  </>}>
    {props.importable !== false && <div role="tablist" aria-label="Source des médias" className="flex shrink-0 gap-1 border-b border-line" onKeyDown={onTabKey}>
      {(['library', 'import'] as const).map(value => <button key={value} type="button" role="tab" id={`${id}-${value}-tab`}
        aria-selected={tab === value} aria-controls={`${id}-${value}`} tabIndex={tab === value ? 0 : -1}
        className={tabClass(value)} onClick={() => setTab(value)}>
        {value === 'library' ? 'Médiathèque' : 'Importer'}
      </button>)}
    </div>}
    {error && <div className="mt-3"><Alert kind="erreur" title="Sélection indisponible">{error}</Alert></div>}
    {/* Les deux panneaux restent montés : changer d'onglet ne perd ni la recherche ni les fichiers en attente. */}
    <div role={props.importable === false ? undefined : 'tabpanel'} id={`${id}-library`}
      aria-labelledby={props.importable === false ? undefined : `${id}-library-tab`} hidden={tab !== 'library'}
      className="mt-3 min-h-0 flex-1 flex-col [&:not([hidden])]:flex">
      <MediaLibrary library={library} variant="picker" activeId={props.multiple ? undefined : choices[0]?.id ?? selectionActive ?? undefined}
        selected={props.multiple ? selected : undefined} onOpen={toggle}
        itemDisabled={item => busy || !compatible(item)
          || Boolean(props.multiple && (props.excludedIds.includes(item.id) || (remaining <= 0 && !selected.has(item.id))))} />
    </div>
    {props.importable !== false && <div role="tabpanel" id={`${id}-import`} aria-labelledby={`${id}-import-tab`} hidden={tab !== 'import'}
      className="mt-3 min-h-0 flex-1 flex-col gap-3 [&:not([hidden])]:flex">
      {remaining <= 0 && <Alert kind="info" title="Sélection complète">
        Ce bloc accepte {props.multiple ? props.limit : 1} média{props.multiple && props.limit > 1 ? 's' : ''} au plus. Retirez un média de la sélection pour en importer un autre.
      </Alert>}
      <MediaImport embedded library={library} type={type} maxFiles={Math.max(0, remaining)} onClose={onClose}
        onBusyChange={setImporting} onUploaded={addImported}
        onFinished={async (complete, destination) => {
          // Les fichiers importés apparaissent dans le dossier de destination, déjà sélectionnés.
          library.setFolder(destination)
          await library.results.refresh()
          if (complete) setTab('library')
        }} />
    </div>}
  </Modal>
}
