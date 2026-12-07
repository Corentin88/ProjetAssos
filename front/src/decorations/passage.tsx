import { useEffect, useState } from 'react'
import type { CSSProperties } from 'react'
import { usePageVisible } from '../hooks/usePageVisible'
import type { Passage } from './art'
import { Fireworks } from './fireworks'
import type { DecorationThemeId } from './themes'

const firstDelay = 6500
const interval = 3 * 60_000
const obstruction = 'dialog:modal, :fullscreen, [data-decoration-pause]'

export function DecorationPassage({ theme, passage }: { theme: DecorationThemeId; passage: Passage }) {
  const visible = usePageVisible()
  const [next, setNext] = useState(() => Date.now() + firstDelay)
  const [running, setRunning] = useState(false)

  useEffect(() => {
    if (!visible || running) return
    let timer: number | undefined
    // Un passage attendu reprend après la fermeture de l'interface qui le retient.
    const observer = new MutationObserver(schedule)
    function schedule() {
      window.clearTimeout(timer)
      observer.disconnect()
      if (document.visibilityState !== 'visible') return
      const delay = next - Date.now()
      if (delay > 0) {
        timer = window.setTimeout(schedule, delay)
      } else if (document.querySelector(obstruction)) {
        observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'data-decoration-pause'] })
      } else {
        setNext(Date.now() + interval)
        setRunning(true)
      }
    }
    schedule()
    document.addEventListener('fullscreenchange', schedule)
    return () => {
      window.clearTimeout(timer)
      observer.disconnect()
      document.removeEventListener('fullscreenchange', schedule)
    }
  }, [next, running, visible])

  if (!running) return null
  if (passage.fireworks) return <div aria-hidden="true" className="deco-root deco-passage deco-passage-sky" data-deco-theme={theme}
    data-paused={visible ? undefined : ''}>
    <Fireworks {...passage.fireworks} onEnd={() => setRunning(false)} />
  </div>
  return <div aria-hidden="true" className="deco-root deco-passage" data-deco-theme={theme}
    data-position={passage.position} data-paused={visible ? undefined : ''}>
    <div className="deco-passage-art" data-reverse={passage.reverse ? '' : undefined}
      style={{ '--deco-passage-duration': `${passage.duration}s` } as CSSProperties}
      onAnimationEnd={event => { if (event.target === event.currentTarget) setRunning(false) }}>
      {passage.image ? <img src={passage.image} alt="" draggable={false} /> : passage.illustration}
    </div>
  </div>
}
