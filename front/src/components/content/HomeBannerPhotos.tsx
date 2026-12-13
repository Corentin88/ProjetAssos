import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { usePageVisible } from '../../hooks/usePageVisible'
import { useAffichage } from '../layout/Affichage'
import { ContentImage } from './ContentImage'
import './homeBannerPhotos.css'

const fadeDuration = 1200

/**
 * `animatedSources` : photos animées, affichées fixes dans ce fond décoratif déjà en mouvement.
 * `children` : décor événementiel posé sur le cadre de la photographie, au-dessus des images.
 */
export function HomeBannerPhotos({ sources, seconds, animatedSources, responsiveSources, children }: {
  sources: string[]; seconds: number; animatedSources?: Set<string>
  /** Déclinaisons (`srcSet`, `sizes`) de chaque photographie, par adresse. */
  responsiveSources?: Map<string, { srcSet?: string; sizes?: string }>
  children?: ReactNode
}) {
  const visible = usePageVisible()
  const { reduireAnimations } = useAffichage()
  const [failed, setFailed] = useState<string[]>([])
  const [ready, setReady] = useState<string[]>([])
  const [current, setCurrent] = useState<string>()
  const [incoming, setIncoming] = useState<string>()
  const [due, setDue] = useState(false)
  const available = sources.filter(source => !failed.includes(source))
  const slideDelay = seconds * 1000
  const active = current && available.includes(current) ? current : available[0]
  const animate = available.length > 1 && !reduireAnimations
  const next = animate ? available[(available.indexOf(active) + 1) % available.length] : undefined
  const fading = Boolean(next && next === incoming)

  useEffect(() => {
    if (!animate || (incoming && !fading)) setIncoming(undefined)
    if (!animate) setDue(false)
  }, [animate, incoming, fading])

  useEffect(() => {
    if (!visible || !animate || due || fading) return
    const timer = window.setTimeout(() => setDue(true), current ? slideDelay - fadeDuration : slideDelay)
    return () => window.clearTimeout(timer)
  }, [animate, current, due, fading, slideDelay, visible])

  useEffect(() => {
    // Une photo déjà chargée part à l’heure prévue. Une photo lente attend son décodage.
    if (!visible || !due || !next || incoming || !ready.includes(next)) return
    setIncoming(next)
    setDue(false)
  }, [due, incoming, next, ready, visible])

  if (!active) return null

  return (
    <div aria-hidden="true" className="home-banner-photos relative min-h-40 overflow-hidden bg-forest-dark
      bg-linear-to-br from-forest to-forest-dark sm:min-h-52 md:min-h-64 md:min-w-0 md:flex-1"
      data-paused={!visible || undefined}>
      {[active, next].filter((source): source is string => Boolean(source)).map(source => {
        const first = source === active
        const entering = !first && fading
        return (
          <ContentImage key={source} src={source} srcSet={responsiveSources?.get(source)?.srcSet} sizes={responsiveSources?.get(source)?.sizes}
            // Première photographie : élément principal de l'accueil sur mobile, demandé en priorité.
            fetchPriority={first && !current ? 'high' : undefined}
            alt="" draggable={false} animated={animatedSources?.has(source)} paused
            className="home-banner-photo absolute inset-0 h-full w-full object-cover object-center"
            data-active={first && ready.includes(source) || undefined}
            data-zoom={animate && (first || entering) || undefined}
            data-entering={entering || undefined}
            style={{ animationDuration: entering ? `${slideDelay}ms, ${fadeDuration}ms` : `${slideDelay}ms` }}
            onLoad={event => {
              if (ready.includes(source)) return
              void event.currentTarget.decode().then(() => setReady(previous => [...previous, source]), () => {
                setFailed(previous => [...previous, source])
              })
            }}
            onAnimationEnd={event => {
              if (!entering || event.animationName !== 'home-banner-fade') return
              setCurrent(source)
              setIncoming(undefined)
            }}
            onError={() => setFailed(previous => [...previous, source])} />
        )
      })}
      {children}
    </div>
  )
}
