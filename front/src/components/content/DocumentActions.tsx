import { useEffect, useRef, useState } from 'react'
import { Download, Eye, FileSpreadsheet, FileText, Presentation } from 'lucide-react'
import type { DocumentPreviewStatus } from '../../types'
import { authErrorMessage, protectedRequest } from '../../lib/auth'
import { useResource } from '../../lib/community'
import { Alert } from '../ui/feedback'
import { Button } from '../ui/form'
import { Modal } from '../ui/overlay'
import { PdfReader } from './PdfReader'

export function DocumentIcon({ extension, className }: { extension: string; className: string }) {
  const Icon = ['xlsx', 'ods', 'csv'].includes(extension) ? FileSpreadsheet
    : ['pptx', 'odp'].includes(extension) ? Presentation : FileText
  return <Icon className={className} aria-hidden="true" />
}

export const documentPreviewLabel: Record<DocumentPreviewStatus, string> = {
  PENDING: 'Aperçu en attente',
  PROCESSING: 'Génération de l’aperçu en cours',
  READY: 'Aperçu disponible',
  FAILED: 'Prévisualisation indisponible',
}

// Cause d'échec exposée par l'API (dépassement de 200 pages) : relancer la conversion n'y changerait rien.
type DocumentPreviewFailure = 'too-many-pages'
const documentPageLimitMessage =
  'Ce document dépasse la limite autorisée de 200 pages. Veuillez le raccourcir ou le diviser en plusieurs documents.'

type TextPreview =
  | { kind: 'txt'; text: string; totalPages: number }
  | { kind: 'csv'; rows: string[][]; total: number; totalPages: number; firstRow: number }

/** Aperçu TXT et CSV paginé par l'API : seule la page affichée est chargée dans le navigateur. */
function DocumentTextReader({ path }: { path: string }) {
  const [page, setPage] = useState(1)
  const { data, error, refresh } = useResource<TextPreview>(`${path}/text?page=${page}`, true)
  if (error) return <Alert kind="erreur" title="Prévisualisation indisponible">
    <p>{error}</p><Button variant="secondaire" onClick={() => void refresh()}>Réessayer</Button>
  </Alert>
  if (!data) return <p role="status">Chargement de l’aperçu…</p>
  const total = data.totalPages
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
    {data.kind === 'csv' && <p className="text-sm text-mist" role="status">
      {data.rows.length ? `Lignes ${data.firstRow} à ${data.firstRow + data.rows.length - 1} sur ${data.total}` : `${data.total} ligne(s)`}
    </p>}
    {data.kind === 'txt'
      ? <pre tabIndex={0} className="min-h-0 flex-1 overflow-auto rounded-lg bg-sand p-3 whitespace-pre-wrap [overflow-wrap:anywhere]">{data.text}</pre>
      : <div role="region" aria-label="Tableau du document CSV" tabIndex={0} className="min-h-0 min-w-0 flex-1 overflow-auto rounded-lg border border-line">
        {/* w-max : un tableau large défile horizontalement au lieu d'écraser ses colonnes. */}
        <table className="w-max min-w-full border-collapse text-left text-sm">
          <tbody>{data.rows.map((row, index) => <tr key={index}>{row.map((cell, column) =>
            <td key={column} className="min-w-24 max-w-[32rem] border border-line px-2 py-1 align-top whitespace-pre-wrap [overflow-wrap:anywhere]">{cell}</td>,
          )}</tr>)}</tbody>
        </table>
      </div>}
    {total > 1 && <div className="flex flex-wrap items-center justify-center gap-2">
      <Button variant="secondaire" size="petit" disabled={page <= 1} onClick={() => setPage(current => current - 1)}>Précédente</Button>
      <span role="status">Page {page} sur {total}</span>
      <Button variant="secondaire" size="petit" disabled={page >= total} onClick={() => setPage(current => current + 1)}>Suivante</Button>
    </div>}
  </div>
}

export function DocumentActions({ path, title, extension, blocked, onRetry }: {
  path: string; title: string; extension: string; blocked?: boolean; onRetry?: () => Promise<unknown>
}) {
  const { data, error, refresh } = useResource<{ status: DocumentPreviewStatus; originalName: string | null; failure?: DocumentPreviewFailure }>(
    blocked ? undefined : `${path}/status`, true)
  const [opened, setOpened] = useState(false)
  const viewButton = useRef<HTMLButtonElement>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const status = data?.status
  const tooLong = status === 'FAILED' && data?.failure === 'too-many-pages'
  useEffect(() => {
    if (status !== 'PENDING' && status !== 'PROCESSING') return
    const timer = window.setTimeout(() => { void refresh() }, 5000)
    return () => window.clearTimeout(timer)
  }, [data, refresh, status])

  async function act(action: () => Promise<unknown>) {
    setBusy(true)
    setActionError('')
    try { await action() }
    catch (error) { setActionError(authErrorMessage(error)) }
    finally { setBusy(false) }
  }

  async function download() {
    const blob = await protectedRequest<Blob>(`${path}/file`, 'GET', undefined, true)
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = data?.originalName ?? `document.${extension}`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  if (blocked || error) return <p className="text-sm text-mist" role="status">Document indisponible.</p>
  if (!status) return <p className="text-sm text-mist" role="status">Vérification de l’accès…</p>
  return <>
    <div className="flex flex-wrap items-center gap-2">
      {status === 'READY' ? <Button ref={viewButton} variant="secondaire" size="petit" onClick={() => setOpened(true)}
        aria-haspopup="dialog" aria-label={`Visualiser ${title}`}>
        <Eye className="size-4" aria-hidden="true" /> Visualiser
      </Button> : <span className="text-sm text-mist" role="status">{documentPreviewLabel[status]}</span>}
      <Button size="petit" variant="secondaire" disabled={busy} onClick={() => void act(download)} aria-label={`Télécharger ${title}`}>
        <Download className="size-4" aria-hidden="true" /> Télécharger
      </Button>
      {status === 'FAILED' && onRetry && !tooLong && <Button size="petit" variant="secondaire" disabled={busy}
        onClick={() => void act(async () => { await onRetry(); await refresh() })}>Relancer la conversion</Button>}
    </div>
    {/* onRetry n'est fourni que par la bibliothèque d'administration : le lecteur public garde le libellé neutre. */}
    {tooLong && onRetry && <Alert kind="erreur" title="Aperçu impossible">{documentPageLimitMessage}</Alert>}
    {extension === 'csv' && <p className="text-sm text-mist">Un tableur peut exécuter les formules du CSV original. L’aperçu les affiche comme du texte.</p>}
    {actionError && <Alert kind="erreur" title="Action impossible">{actionError}</Alert>}
    {/* Ouverture directe du lecteur agrandi : pas d'aperçu réduit intermédiaire. */}
    {opened && <Modal open title={title} size="fullscreen" onClose={() => {
      setOpened(false)
      // Le focus revient sur « Visualiser » sans faire défiler l'article.
      requestAnimationFrame(() => viewButton.current?.focus({ preventScroll: true }))
    }}>
      {extension === 'txt' || extension === 'csv' ? <DocumentTextReader path={path} />
        : <PdfReader title={title} path={path} secure fullscreen
          fallbackText="La page ne peut pas être affichée. Vous pouvez télécharger le document original." />}
    </Modal>}
  </>
}
