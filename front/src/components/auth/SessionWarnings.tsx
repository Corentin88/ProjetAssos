import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { authErrorMessage, continueSession, sessionTimingEvent, useAuthSession, useLogout } from '../../lib/auth'
import { retourDepuis } from '../../lib/auth-return'
import { useResource } from '../../lib/community'
import { answerEditorLogout, useEditorLogoutConfirmation, usePendingRecovery } from '../../lib/editor-recovery'
import { usePageVisible } from '../../hooks/usePageVisible'
import { sessionWarning } from '../../lib/session-warning'
import type { SessionTiming } from '../../lib/session-warning'
import { Button } from '../ui/form'
import { ConfirmDialog, Modal } from '../ui/overlay'

export function SessionWarnings() {
  const { user, signingOut } = useAuthSession()
  const pending = usePendingRecovery(user?.id)
  const confirmingLogout = useEditorLogoutConfirmation()
  return <>
    {user?.statut === 'actif' && <ExpiryDialog key={user.id} owner={user.id} pending={pending} hidden={confirmingLogout || signingOut} />}
    {confirmingLogout && <ConfirmDialog open title="Déconnexion et modifications non enregistrées"
      onClose={() => answerEditorLogout(false)} onConfirm={() => answerEditorLogout(true)}
      cancelLabel="Revenir enregistrer" confirmLabel="Se déconnecter et abandonner">
      <p>Enregistrez le brouillon dans l’éditeur pour le retrouver après la déconnexion.</p>
    </ConfirmDialog>}
  </>
}

function ExpiryDialog({ owner, pending, hidden }: { owner: string; pending: boolean; hidden: boolean }) {
  const { data, error, refresh, updatedAt } = useResource<SessionTiming>('/auth/session', true, { keepDataOnError: true })
  const visible = usePageVisible()
  const [now, setNow] = useState(Date.now)
  const [dismissed, setDismissed] = useState('')
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const checkedAt = useRef<number>()
  const location = useLocation()
  const navigate = useNavigate()
  const logout = useLogout()

  useEffect(() => {
    function synchronize() {
      if (document.visibilityState !== 'visible') return
      setNow(Date.now())
      void refresh()
    }
    const clock = window.setInterval(() => setNow(Date.now()), 1000)
    // La lecture périodique voit aussi l’activité des autres onglets. Elle ne modifie pas la session.
    const poll = window.setInterval(synchronize, 60_000)
    window.addEventListener('focus', synchronize)
    document.addEventListener('visibilitychange', synchronize)
    window.addEventListener(sessionTimingEvent, synchronize)
    return () => {
      clearInterval(clock)
      clearInterval(poll)
      window.removeEventListener('focus', synchronize)
      document.removeEventListener('visibilitychange', synchronize)
      window.removeEventListener(sessionTimingEvent, synchronize)
    }
  }, [refresh])

  const warning = data && updatedAt !== undefined ? sessionWarning(data, Math.max(0, now - updatedAt)) : undefined
  const expired = warning?.remaining === 0
  useEffect(() => {
    if (!expired || !data || checkedAt.current === data.now) return
    checkedAt.current = data.now
    void refresh()
  }, [data, expired, refresh])

  const key = warning?.absolute ? `${data?.sessionId}:absolue` : `${data?.sessionId}:${data?.inactivityExpiresAt}`
  if (!warning?.near || key === dismissed || hidden || !visible || location.pathname === '/connexion') return null

  async function act(action: () => Promise<void>) {
    setBusy(true)
    setActionError('')
    try { await action() }
    catch (reason) { setActionError(authErrorMessage(reason)) }
    finally { setBusy(false) }
  }
  const seconds = Math.ceil(warning.remaining / 1000)
  return <Modal open sessionWarning onClose={() => setDismissed(key)} title="Votre session va bientôt expirer"
    footer={<div className="flex flex-wrap justify-end gap-2">
      <Button variant="blanc" disabled={busy} onClick={() => void act(logout)}>Se déconnecter</Button>
      {warning.absolute
        ? <Button disabled={busy} onClick={() => navigate('/connexion', {
          state: { ...retourDepuis(location), accountId: owner },
        })}>Se reconnecter</Button>
        : <Button disabled={busy || expired} onClick={() => void act(continueSession)}>Continuer ma session</Button>}
    </div>}>
    <div className="grid gap-3">
      <p>{warning.absolute
        ? 'La durée maximale de connexion approche. Identifiez-vous à nouveau pour continuer.'
        : 'Vous n’avez pas interagi avec le site depuis un certain temps. Continuez votre session pour poursuivre votre travail.'}</p>
      {!expired && <p role="timer" aria-live="off" className="font-bold">
        Temps restant {Math.floor(seconds / 60)} min {String(seconds % 60).padStart(2, '0')} s
      </p>}
      {expired && <p role="status">Vérification de la session…</p>}
      {pending && <p>Votre rédaction non enregistrée reste temporairement disponible dans cet onglet après reconnexion.</p>}
      {(actionError || error) && <p role="alert">{actionError || 'Échéance non confirmée. La vérification reprendra dès que le serveur répondra.'}</p>}
    </div>
  </Modal>
}
