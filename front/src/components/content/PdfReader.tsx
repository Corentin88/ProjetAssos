import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Maximize2, Minus, Plus } from 'lucide-react'
import { protectedRequest, request } from '../../lib/auth'
import { useResource } from '../../lib/community'
import { pdfTransferTimeoutMs } from '../../lib/content'
import { Button } from '../ui/form'
import { Modal } from '../ui/overlay'

const minZoom = 0.5
const maxZoom = 4
const zoomStep = 1.25

/** Charge une page rendue par l'API (WebP sans perte pour les PDF, PNG pour les documents) ; renvoie une URL locale, vide en cas d'échec. */
function usePageImage(pagePath: string | undefined, secure: boolean) {
  const [image, setImage] = useState<{ path: string; url?: string; width?: number; height?: number }>()
  useEffect(() => {
    if (!pagePath) return
    let cancelled = false
    let url: string | undefined
    const response = secure
      ? protectedRequest<Blob>(pagePath, 'GET', undefined, true, pdfTransferTimeoutMs)
      : request<Blob>(pagePath, 'GET', undefined, undefined, true, pdfTransferTimeoutMs)
    void response.then(async blob => {
      if (cancelled) return
      if (!(blob.type === 'image/png' || blob.type === 'image/webp') || !blob.size) return setImage({ path: pagePath })
      url = URL.createObjectURL(blob)
      // L'image est décodée avant d'être affichée : ses dimensions sont connues dès son insertion,
      // l'emplacement réservé est remplacé sans décaler le reste de l'article.
      const probe = new Image()
      probe.src = url
      await probe.decode?.().catch(() => undefined)
      if (cancelled) return
      setImage({ path: pagePath, url, width: probe.naturalWidth || undefined, height: probe.naturalHeight || undefined })
    }).catch(() => {
      if (!cancelled) setImage({ path: pagePath })
    })
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [pagePath, secure])
  return image?.path === pagePath ? image : undefined
}

/** Facteur de zoom manuel, ou « width » : ajustement à la largeur, recalculé à chaque page et redimensionnement. */
type Zoom = number | 'width'

/**
 * Vue agrandie avec zoom. 100 % correspond à la page entière visible ; les proportions sont toujours
 * conservées. Au-delà de la définition de l'image standard (1 800 px), la page est redemandée en haute
 * définition (3 000 px) pour rester nette ; l'image standard reste affichée si cette demande échoue.
 */
function ZoomablePage({ url, hdPath, secure, alt, zoom, setZoom, onError }: {
  url: string; hdPath: string; secure: boolean; alt: string; zoom: Zoom; setZoom: (zoom: Zoom) => void; onError: () => void
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const [area, setArea] = useState({ width: 0, height: 0 })
  const [natural, setNatural] = useState({ width: 0, height: 0 })

  useEffect(() => {
    const element = viewport.current
    if (!element) return
    // Mesures indépendantes des barres de défilement, sinon leur apparition modifierait l'ajustement
    // (débordement de 15 px en mode Largeur) : la gouttière verticale est toujours réservée
    // (scrollbar-gutter), donc clientWidth ne varie pas ; offsetHeight inclut l'éventuelle barre horizontale.
    const observer = new ResizeObserver(() => setArea({ width: element.clientWidth, height: element.offsetHeight }))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const ratio = natural.width && natural.height ? natural.width / natural.height : 0
  const fittedWidth = ratio ? Math.min(area.width, Math.floor(area.height * ratio)) : 0
  const scale = zoom === 'width' ? (fittedWidth ? area.width / fittedWidth : 1) : zoom
  const width = zoom === 'width' ? area.width : fittedWidth * zoom
  const needsHd = Boolean(natural.width) && width * window.devicePixelRatio > natural.width * 1.05
  const hd = usePageImage(needsHd ? hdPath : undefined, secure)
  const setZoomWithin = (value: number) => setZoom(Math.min(maxZoom, Math.max(minZoom, value)))

  function onKeyDown(event: KeyboardEvent) {
    // Une page agrandie se parcourt aux flèches ; le changement de page reste disponible par les boutons.
    const element = viewport.current
    if (element && element.scrollWidth > element.clientWidth && ['ArrowLeft', 'ArrowRight'].includes(event.key))
      event.stopPropagation()
  }

  return <div className="flex min-h-0 flex-1 flex-col gap-2">
    <div className="flex flex-wrap items-center justify-center gap-2" role="group" aria-label="Zoom">
      <Button size="petit" variant="secondaire" disabled={scale <= minZoom} onClick={() => setZoomWithin(scale / zoomStep)}>
        <Minus className="size-4" aria-hidden="true" /><span className="sr-only">Zoom arrière</span>
      </Button>
      <output className="min-w-16 text-center text-sm font-bold" aria-live="polite">{Math.round(scale * 100)} %</output>
      <Button size="petit" variant="secondaire" disabled={scale >= maxZoom} onClick={() => setZoomWithin(scale * zoomStep)}>
        <Plus className="size-4" aria-hidden="true" /><span className="sr-only">Zoom avant</span>
      </Button>
      <Button size="petit" variant="secondaire" disabled={zoom === 1} onClick={() => setZoom(1)}>Page entière</Button>
      <Button size="petit" variant="secondaire" disabled={!fittedWidth || zoom === 'width'}
        onClick={() => setZoom('width')}>Largeur</Button>
    </div>
    {/* m-auto centre la page sans empêcher le défilement vers le haut ou la gauche lorsqu'elle déborde. */}
    <div ref={viewport} tabIndex={0} role="region" aria-label={`${alt} — zone de lecture`} onKeyDown={onKeyDown}
      className="flex min-h-0 flex-1 overflow-auto overscroll-contain rounded-lg bg-sand scrollbar-gutter-stable">
      <img src={hd?.url ?? url} alt={alt} draggable={false} onError={() => { if (!hd?.url) onError() }}
        onLoad={event => {
          // Les dimensions de référence sont celles de l'image standard, pas de la version haute définition.
          if (event.currentTarget.src === url)
            setNatural({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })
        }}
        style={width ? { width, maxWidth: 'none' } : undefined}
        className={width ? 'm-auto h-auto shrink-0 bg-white' : 'invisible'} />
    </div>
  </div>
}

export function PdfReader({ title, path, secure, fullscreen = false, fallbackText = 'Le lecteur intégré ne peut pas afficher cette page. Utilisez « Consulter le PDF » pour ouvrir le document.' }: {
  /** fullscreen : affiche directement la vue agrandie, sans aperçu réduit, dans une fenêtre déjà ouverte. */
  title: string; path: string; secure: boolean; fullscreen?: boolean; fallbackText?: string
}) {
  // Lecteur hors de l'écran : rien n'est demandé (conversion par le worker, page de plusieurs centaines
  // de Kio) tant que le visiteur n'en approche pas.
  const [near, setNear] = useState(fullscreen)
  const info = useResource<{ pages: number }>(near ? `${path}/info` : undefined, secure)
  const [page, setPage] = useState(1)
  const [expanded, setExpanded] = useState(false)
  // Le zoom appartient au lecteur : il est conservé d'une page à l'autre, chaque page s'ouvrant en haut à gauche.
  const [zoom, setZoom] = useState<Zoom>(1)
  const expandButton = useRef<HTMLButtonElement>(null)
  const reader = useRef<HTMLElement>(null)
  useEffect(() => {
    const section = reader.current
    if (!section) return
    // Le lecteur intégré suspend aussi les ornements lorsqu'il est à l'écran.
    const observer = new IntersectionObserver(([entry]) => section.toggleAttribute('data-decoration-pause', entry.isIntersecting))
    observer.observe(section)
    return () => {
      observer.disconnect()
      section.removeAttribute('data-decoration-pause')
    }
  }, [])
  useEffect(() => {
    const section = reader.current
    if (near || !section) return
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true)
      return
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setNear(true)
    }, { rootMargin: '400px 0px' })
    observer.observe(section)
    return () => observer.disconnect()
  }, [near])
  const pages = info.data?.pages ?? 0
  // La première page est demandée en même temps que le nombre de pages (tout PDF en a au moins une) :
  // une seule attente réseau avant l'affichage au lieu de deux.
  const pagePath = near && !info.error && (pages || page === 1) ? `${path}/page?page=${page}` : undefined
  const currentImage = usePageImage(pagePath, secure)
  const [brokenUrl, setBrokenUrl] = useState<string>()

  function move(offset: number) {
    setPage(current => Math.max(1, Math.min(pages, current + offset)))
  }

  function onKeyDown(event: KeyboardEvent) {
    if (!pages || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    move(event.key === 'ArrowLeft' ? -1 : 1)
  }

  function close() {
    setExpanded(false)
    setZoom(1)
    requestAnimationFrame(() => expandButton.current?.focus({ preventScroll: true }))
  }

  const unavailable = Boolean(info.error || (currentImage && (!currentImage.url || currentImage.url === brokenUrl)))
  const alt = `${title} — page ${page} sur ${pages}`
  const fallback = <p role="status" className="text-brique">
    {fallbackText}
  </p>
  const loading = <p role="status" className="text-sm text-mist">Chargement de la page…</p>
  const controls = pages > 0 && <div className="flex flex-wrap items-center justify-center gap-2">
    <Button size="petit" variant="secondaire" disabled={page <= 1} onClick={() => move(-1)}>Précédente</Button>
    <span className="text-sm text-mist" role="status">Page {page} sur {pages}</span>
    <Button size="petit" variant="secondaire" disabled={page >= pages} onClick={() => move(1)}>Suivante</Button>
  </div>
  // En mode intégré, la fenêtre agrandie est dans la section : son gestionnaire de flèches suffit.
  const largeView = <div className="flex min-h-0 flex-1 flex-col gap-3" onKeyDown={fullscreen ? onKeyDown : undefined}>
    {unavailable ? fallback : !currentImage?.url ? loading
      : <ZoomablePage key={page} url={currentImage.url} hdPath={`${path}/hd?page=${page}`} secure={secure} alt={alt}
        zoom={zoom} setZoom={setZoom} onError={() => setBrokenUrl(currentImage.url)} />}
    {controls}
  </div>

  if (fullscreen) return largeView

  // Pendant le chargement, la place d'une page A4 en portrait (bornée comme la page affichée) est réservée
  // et les commandes sont déjà affichées, désactivées : l'arrivée de la page ne décale plus l'article.
  const waiting = !unavailable && !pages
  const waitingControls = waiting && <div className="flex flex-wrap items-center justify-center gap-2" aria-hidden="true">
    <Button size="petit" variant="secondaire" disabled tabIndex={-1}>Précédente</Button>
    <span className="text-sm text-mist">Page 1 sur …</span>
    <Button size="petit" variant="secondaire" disabled tabIndex={-1}>Suivante</Button>
  </div>
  return <section ref={reader} aria-label={`Lecteur PDF — ${title}`} className="grid min-w-0 gap-3" onKeyDown={onKeyDown}>
    <div className="grid min-w-0 place-items-center rounded-lg bg-white p-2">
      {unavailable ? fallback : !currentImage?.url
        ? <div className={`grid w-full place-items-center ${page === 1 ? 'aspect-[1/1.4142] max-h-[72dvh]' : ''}`}>{loading}</div>
        : <img src={currentImage.url} alt={alt} width={currentImage.width} height={currentImage.height}
          onError={() => setBrokenUrl(currentImage.url)}
          className="mx-auto h-auto max-h-[72dvh] max-w-full object-contain" />}
    </div>
    {pages > 0 ? controls : waitingControls}
    {(pages > 0 || waiting) && <button ref={expandButton} type="button" onClick={() => setExpanded(true)} aria-haspopup="dialog"
      disabled={!pages} className="inline-flex min-h-11 items-center justify-self-center gap-2 rounded-lg px-3 font-bold text-forest underline disabled:opacity-50">
      <Maximize2 aria-hidden="true" className="size-4" /> Agrandir le lecteur
    </button>}
    {expanded && <Modal open onClose={close} title={title} size="fullscreen">{largeView}</Modal>}
  </section>
}
