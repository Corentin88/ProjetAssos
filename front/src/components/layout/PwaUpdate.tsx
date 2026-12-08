import { useEffect, useRef, useState } from 'react'
import { asset } from '../../lib/assets'
import { useCurrentUser } from '../../lib/auth'
import { readRecovery, usePendingRecovery } from '../../lib/editor-recovery'
import { mayReload, observeWorkerUpdates } from '../../lib/pwa-update'
import { Button } from '../ui/form'

export function PwaUpdate() {
  const user = useCurrentUser()
  const draft = usePendingRecovery(user?.id)
  const [available, setAvailable] = useState(false)
  const [deferred, setDeferred] = useState(false)
  const [online, setOnline] = useState(() => navigator.onLine)
  const activate = useRef<() => void>()
  const userId = useRef(user?.id)
  userId.current = user?.id

  useEffect(() => {
    const connection = () => setOnline(navigator.onLine)
    window.addEventListener('online', connection)
    window.addEventListener('offline', connection)
    return () => {
      window.removeEventListener('online', connection)
      window.removeEventListener('offline', connection)
    }
  }, [])

  useEffect(() => {
    if (!import.meta.env.PROD || !window.isSecureContext || !('serviceWorker' in navigator)) return
    const workers = navigator.serviceWorker
    let stopped = false
    let stop: (() => void) | undefined
    void workers.register(asset('service-worker.js'), { updateViaCache: 'none' }).then(registration => {
      if (stopped) return
      const updates = observeWorkerUpdates(workers, registration, setAvailable, () => {
        // Vérifier à nouveau au moment du rechargement, après l'activation du worker.
        if (navigator.onLine && mayReload(Boolean(readRecovery(userId.current)), () =>
          window.confirm('Le rechargement efface les saisies non enregistrées de cet onglet. Avez-vous enregistré vos modifications ?'))) {
          window.location.reload()
        }
      })
      activate.current = updates.activate
      let lastCheck = Date.now()
      const check = () => {
        if (document.visibilityState !== 'visible' || !navigator.onLine || Date.now() - lastCheck < 60_000) return
        lastCheck = Date.now()
        void registration.update().catch(() => undefined)
      }
      const timer = window.setInterval(check, 60_000)
      window.addEventListener('focus', check)
      window.addEventListener('online', check)
      stop = () => {
        updates.disconnect()
        activate.current = undefined
        window.clearInterval(timer)
        window.removeEventListener('focus', check)
        window.removeEventListener('online', check)
      }
    }).catch(() => undefined)
    return () => { stopped = true; stop?.() }
  }, [])

  const showUpdate = available && !deferred
  if (!showUpdate && online) return null
  return <section aria-label={showUpdate ? 'Mise à jour de l’application' : 'Connexion Internet'}
    className="pointer-events-auto fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-[max(1rem,env(safe-area-inset-left))] right-[max(1rem,env(safe-area-inset-right))] z-40 w-auto max-w-sm rounded-xl border border-line bg-white p-3 text-bark shadow-lg sm:right-auto">
    {!online && <p role="status" className="font-bold">Connexion Internet indisponible.</p>}
    {showUpdate && <>
      <p role="status" className="font-bold">Une nouvelle version est disponible.</p>
      {draft && <p className="mt-1 text-sm">Enregistrez le brouillon pour mettre à jour.</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="petit" disabled={draft || !online} onClick={() => {
          if (navigator.onLine && !readRecovery(user?.id)) activate.current?.()
        }}>Mettre à jour</Button>
        <Button size="petit" variant="secondaire" onClick={() => setDeferred(true)}>Plus tard</Button>
      </div>
    </>}
  </section>
}
