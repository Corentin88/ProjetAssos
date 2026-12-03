import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react'
import type { Article } from '../../types'
import { articleAuthorLabel, articleCoverMediaId, getMedia, publicBlocks } from '../../lib/selectors'
import { formatDate } from '../../lib/format'
import { mediaUrl } from '../../lib/assets'
import { usePageVisible } from '../../hooks/usePageVisible'
import { Button, buttonClasses } from '../ui/form'
import { useAffichage } from '../layout/Affichage'
import { NeutralArticleVisual } from './NeutralArticleVisual'
import './articleCarousel.css'
import { ContentImage } from './ContentImage'

/** Carrousel d'articles mis en avant (§26) — accessibilité RGAA :
 *  contrôles explicites, pause possible, autoplay respecte
 *  prefers-reduced-motion, aria-roledescription */
export function ArticleCarousel({ articles, seconds }: { articles: Article[]; seconds: number }) {
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(true)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [pressed, setPressed] = useState(false)
  const [cycle, setCycle] = useState(0)
  const elapsed = useRef(0)
  const progress = useRef<HTMLDivElement>(null)
  const visible = usePageVisible()
  const { reduireAnimations } = useAffichage()
  const slideDuration = seconds * 1000
  const total = articles.length
  // Un article peut être retiré de la liste en cours de consultation.
  const indexActif = Math.max(0, Math.min(index, total - 1))
  const article = articles[indexActif]
  const rotation = playing && !reduireAnimations && total > 1
  const running = rotation && visible && !hovered && !focused && !pressed

  useEffect(() => {
    elapsed.current = 0
    if (progress.current) progress.current.style.transform = 'scaleX(0)'
  }, [article?.id, cycle, slideDuration])

  useEffect(() => {
    if (!running) return
    let previous = performance.now()
    let frame = requestAnimationFrame(tick)

    // La barre et la rotation partagent le même temps écoulé, conservé pendant la pause.
    function tick(now: number) {
      elapsed.current += Math.max(0, now - previous)
      previous = now
      const ratio = Math.min(1, elapsed.current / slideDuration)
      if (progress.current) progress.current.style.transform = `scaleX(${ratio})`
      if (ratio === 1) {
        setIndex((indexActif + 1) % total)
        setCycle(value => value + 1)
      } else {
        frame = requestAnimationFrame(tick)
      }
    }

    return () => cancelAnimationFrame(frame)
  }, [article?.id, cycle, indexActif, running, slideDuration, total])

  if (!article) return null

  const cover = getMedia(articleCoverMediaId(article))
  const changeArticle = (target: number) => {
    setIndex((target + total) % total)
    setCycle(value => value + 1)
  }

  // Pause automatique lorsque la région a le focus ou est survolée.
  return (
    <section aria-roledescription="carrousel" aria-label="Articles mis en avant" className="carte overflow-hidden"
      onPointerEnter={event => { if (event.pointerType !== 'touch') setHovered(true) }}
      onPointerLeave={() => { setHovered(false); setPressed(false) }}
      onPointerDown={() => setPressed(true)}
      onPointerUp={() => setPressed(false)}
      onPointerCancel={() => setPressed(false)}
      onFocus={event => {
        // Le bouton Lecture peut relancer la rotation tout en gardant le focus.
        setFocused(!event.target.hasAttribute('data-carousel-playback')
          && (event.target.matches(':focus-visible') || Boolean(event.target.closest('[aria-live]'))))
      }}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false) }}
    >
      <div
        aria-live={running ? 'off' : 'polite'}
        aria-atomic="true"
        className="grid md:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]"
        data-paused={!visible || undefined}
      >
        <div className="relative min-h-44 overflow-hidden bg-leaf-pale sm:min-h-60 md:min-h-72">
          <div key={article.id} className="article-carousel-enter absolute inset-0">
            {cover ? (
              // Aperçu fixe d'une couverture animée : l'animation reste visible dans l'article.
              <ContentImage src={mediaUrl(cover.file)} alt="" animated={cover.animated} paused
                className={`h-full w-full ${cover.fromPdf ? 'bg-sand object-contain p-2' : 'object-cover'}`} />
            ) : (
              <NeutralArticleVisual className="h-full w-full" />
            )}
          </div>
        </div>
        {/* Le texte de chaque article contribue à la hauteur, même hors de l’écran. */}
        <div className="grid min-w-0 bg-sand">
          {articles.map(item => {
            const active = item.id === article.id
            const date = item.publishedAt ?? item.updatedAt
            const preview = publicBlocks(item).find(block => block.type === 'paragraphe' && block.text)?.text
            return (
              <div key={item.id} aria-hidden={!active || undefined}
                className={`${active ? 'article-carousel-enter' : 'invisible'} col-start-1 row-start-1 min-w-0 self-center p-5 [overflow-wrap:anywhere] sm:p-7 lg:p-9`}>
                <p className="text-sm font-bold text-forest"><time dateTime={date}>{formatDate(date)}</time></p>
                <h3 className="mt-2 text-xl leading-tight text-forest sm:text-2xl lg:text-3xl">{item.titre}</h3>
                <p className="mt-1 text-sm text-mist">{articleAuthorLabel(item)}</p>
                {preview && <p className="mt-3 line-clamp-3 text-base text-bark">{preview}</p>}
                {active ? (
                  <Link to={`/actualites/${item.slug}`} state={{ from: '/' }} className={`mt-4 ${buttonClasses('primaire', 'petit')}`}>
                    Lire l’article <span className="sr-only"> : {item.titre}</span>
                    <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0" />
                  </Link>
                ) : (
                  <span className={`mt-4 ${buttonClasses('primaire', 'petit')}`}>Lire l’article</span>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {/* Contrôles du carrousel */}
      {total > 1 ? (
        <>
          {!reduireAnimations && (
            <div aria-hidden="true" className="h-1 bg-leaf-pale">
              <div ref={progress} className="h-full origin-left bg-forest" style={{ transform: 'scaleX(0)' }} />
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-line bg-white px-3 py-2.5 sm:px-5">
            <div className="flex flex-wrap items-center gap-1 sm:gap-2">
              <Button variant="secondaire" size="petit" className="gap-1 px-2! sm:px-4!" onClick={() => changeArticle(indexActif - 1)}>
                <ChevronLeft aria-hidden="true" className="h-4 w-4 shrink-0" />
                Précédent
              </Button>
              <Button variant="secondaire" size="petit" className="gap-1 px-2! sm:px-4!" disabled={reduireAnimations} data-carousel-playback
                onClick={() => setPlaying(active => !active)}>
                {rotation ? <Pause aria-hidden="true" className="h-4 w-4 shrink-0" /> : <Play aria-hidden="true" className="h-4 w-4 shrink-0" />}
                {rotation ? 'Pause' : 'Lecture'}
              </Button>
              <Button variant="secondaire" size="petit" className="gap-1 px-2! sm:px-4!" onClick={() => changeArticle(indexActif + 1)}>
                Suivant
                <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0" />
              </Button>
            </div>
            <p className="text-sm font-bold text-forest">Article {indexActif + 1} sur {total}</p>
          </div>
        </>
      ) : null}
    </section>
  )
}
