import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { authErrorMessage, logout, protectedRequest } from '../../lib/auth'
import { useResource } from '../../lib/community'
import { formatDateTime } from '../../lib/format'
import { Button } from '../../components/ui/form'
import { Alert } from '../../components/ui/feedback'
import { ConfirmDialog } from '../../components/ui/overlay'
import { useToast } from '../../hooks/useToast'

type SessionActive = { id: string; createdAt: string; expiresAt: string; current: boolean }
type Action = { type: 'session'; id: string } | { type: 'autres' | 'toutes' }

export function SessionsActives() {
  const { data, error, refresh } = useResource<SessionActive[]>('/auth/sessions', true)
  const [action, setAction] = useState<Action>()
  const [busy, setBusy] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const { toast } = useToast()
  const navigate = useNavigate()
  const sessions = data?.filter(session => Date.parse(session.expiresAt) > Date.now()) ?? []
  const others = sessions.filter(session => !session.current)
  const label = action?.type === 'toutes' ? 'Tout déconnecter'
    : action?.type === 'autres' ? 'Déconnecter les autres sessions' : 'Déconnecter cette session'

  async function confirmer() {
    if (!action || busy) return
    setBusy(true)
    setAction(undefined)
    try {
      if (action.type === 'toutes') {
        await logout(true)
        navigate('/connexion', { replace: true })
        return
      }
      await protectedRequest(action.type === 'session' ? `/auth/sessions/${action.id}` : '/auth/sessions/others', 'DELETE')
      await refresh()
      heading.current?.focus({ preventScroll: true })
      toast(action.type === 'session' ? 'Session déconnectée.' : 'Autres sessions déconnectées.')
    } catch (err) {
      toast(authErrorMessage(err), 'erreur')
      await refresh()
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby="sessions-actives" className="min-w-0 rounded-2xl border border-line bg-white p-4 sm:p-6 lg:col-span-2">
      <h2 ref={heading} tabIndex={-1} id="sessions-actives" className="text-xl text-forest">Mes appareils et connexions</h2>
      <p className="mt-2 text-mist">Chaque session correspond à une connexion. Plusieurs onglets peuvent partager la même session.</p>
      {error ? <Alert kind="erreur" title="Sessions indisponibles">{error}</Alert>
        : !data ? <p className="mt-4" role="status">Chargement des sessions…</p>
        : !sessions.length ? <p className="mt-4" role="status">Aucune session active.</p>
        : <ul className="mt-4 grid gap-2">
          {[...sessions.filter(session => session.current), ...others].map(session => (
            <li key={session.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-sand p-3">
              <div>
                <strong>{session.current ? 'Session actuelle' : 'Autre session'}</strong>
                <p className="text-mist">Ouverte le <time dateTime={session.createdAt}>{formatDateTime(session.createdAt)}</time></p>
              </div>
              {!session.current && <Button variant="secondaire" size="petit" disabled={busy}
                aria-label={`Déconnecter la session ouverte le ${formatDateTime(session.createdAt)}`}
                onClick={() => setAction({ type: 'session', id: session.id })}>Déconnecter</Button>}
            </li>
          ))}
        </ul>}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="secondaire" size="petit" disabled={busy || !others.length} onClick={() => setAction({ type: 'autres' })}>
          Déconnecter les autres sessions
        </Button>
        <Button variant="secondaire" size="petit" disabled={busy} onClick={() => setAction({ type: 'toutes' })}>
          Tout déconnecter
        </Button>
        {(data || error) && <Button variant="fantome" size="petit" disabled={busy} onClick={() => void refresh()}>
          {error ? 'Réessayer' : 'Actualiser la liste'}
        </Button>}
      </div>
      <ConfirmDialog open={Boolean(action)} title={label} confirmLabel={label}
        onClose={() => setAction(undefined)} onConfirm={() => void confirmer()}>
        {action?.type === 'toutes' ? 'Toutes vos sessions seront fermées, y compris celle-ci.'
          : 'La session actuelle restera ouverte.'}
      </ConfirmDialog>
    </section>
  )
}
