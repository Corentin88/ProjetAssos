import { useEffect, useRef, useState } from 'react'
import type { ComponentProps } from 'react'
import { Pause, Play } from 'lucide-react'
import { loadProtectedImage } from '../../lib/protectedImages'
import { useAffichage } from '../layout/Affichage'
import { Button } from '../ui/form'

type ContentImageProps = ComponentProps<'img'> & {
  /** WebP animé : peut être figé sur une image fixe. */
  animated?: boolean
  /** Animation suspendue par l'utilisateur, ou aperçu volontairement fixe. */
  paused?: boolean
}

export function ContentImage({ src, animated, paused, loading: requestedLoading, ...props }: ContentImageProps) {
  const protectedPath = src?.startsWith('/admin/content/media/') ? src : undefined
  const [loaded, setLoaded] = useState<{ path: string; url: string }>()
  const ref = useRef<HTMLImageElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const { reduireAnimations } = useAffichage()
  // Animation figée si l'utilisateur réduit les animations (préférence système ou réglage du site) ou la met en pause.
  const frozen = Boolean(animated && (reduireAnimations || paused))
  // Une image masquée n'est jamais « proche de l'écran » : le chargement différé ne se déclencherait pas.
  const loading = frozen ? undefined : requestedLoading
  const source = protectedPath ? (loaded?.path === protectedPath ? loaded.url : undefined) : src
  useEffect(() => {
    if (!protectedPath) return
    let alive = true
    let objectUrl: string | undefined
    function load() {
      if (!protectedPath) return
      void loadProtectedImage(protectedPath).then(blob => {
        if (alive) {
          objectUrl = URL.createObjectURL(blob)
          setLoaded({ path: protectedPath, url: objectUrl })
        }
      }).catch(() => {})
    }
    // Les miniatures protégées passent par fetch, hors du chargement différé natif.
    const observer = loading === 'lazy' && ref.current && typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(entries => {
          if (!entries.some(entry => entry.isIntersecting)) return
          observer?.disconnect()
          load()
        }, { rootMargin: '160px' })
      : undefined
    if (observer && ref.current) observer.observe(ref.current)
    else load()
    return () => {
      alive = false
      observer?.disconnect()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [protectedPath, loading])
  useEffect(() => {
    const image = ref.current
    if (!frozen || !image) return
    // Le canevas reçoit une copie fixe de l'image en pleine résolution : aucune requête supplémentaire.
    function draw() {
      if (!image?.naturalWidth || !canvas.current) return
      canvas.current.width = image.naturalWidth
      canvas.current.height = image.naturalHeight
      canvas.current.getContext('2d')?.drawImage(image, 0, 0)
    }
    if (image.complete) draw()
    image.addEventListener('load', draw)
    return () => image.removeEventListener('load', draw)
  }, [frozen, source])
  const image = <img {...props} ref={ref} src={source} loading={loading} hidden={frozen || props.hidden} />
  if (!frozen) return image
  const { alt, className, style, width, height, ...attributes } = props
  const dataAttributes = Object.fromEntries(Object.entries(attributes).filter(([key]) => key.startsWith('data-')))
  return <>
    {image}
    <canvas ref={canvas} width={width} height={height} className={className} style={style} {...dataAttributes}
      role={alt ? 'img' : undefined} aria-label={alt || undefined} aria-hidden={alt ? undefined : true} />
  </>
}

/** Image de contenu suivie, si elle est animée, du bouton qui permet de la mettre en pause. */
export function PausableContentImage(props: Omit<ContentImageProps, 'paused'>) {
  const [paused, setPaused] = useState(false)
  return <>
    <ContentImage {...props} paused={paused} />
    {props.animated && <AnimationToggle paused={paused} onToggle={() => setPaused(value => !value)} className="m-2 self-end" />}
  </>
}

/**
 * Bouton commun de pause des images animées (WCAG 2.2.2). Inutile quand les animations sont déjà
 * réduites : l'image est alors affichée fixe.
 */
export function AnimationToggle({ paused, onToggle, className = '' }: { paused: boolean; onToggle: () => void; className?: string }) {
  const { reduireAnimations } = useAffichage()
  if (reduireAnimations) return null
  return <Button size="petit" variant="secondaire" className={className} aria-pressed={paused} onClick={onToggle}>
    {paused ? <Play aria-hidden="true" className="h-4 w-4" /> : <Pause aria-hidden="true" className="h-4 w-4" />}
    {paused ? 'Lire l’animation' : 'Mettre l’animation en pause'}
  </Button>
}
