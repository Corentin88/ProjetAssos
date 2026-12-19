import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { MailCheck } from 'lucide-react'
import { ApiError, authErrorMessage } from '../../lib/auth'
import { confirmNewsletter } from '../../lib/newsletter'
import { Button } from '../../components/ui/form'
import { Alert } from '../../components/ui/feedback'

const route = '/newsletter/confirmer'

/**
 * Confirmation de l'abonnement (double opt-in). La confirmation exige un clic : les outils qui
 * ouvrent automatiquement les liens des e-mails (antivirus, aperçus) ne valident rien à la place
 * de la personne. Le jeton est retiré de l'adresse dès l'ouverture.
 */
export function NewsletterConfirmation() {
  const { search } = useLocation()
  const [token] = useState(() => new URLSearchParams(search).get('token'))
  const [etat, setEtat] = useState<'attente' | 'confirme' | 'invalide' | 'erreur'>(
    token && /^[A-Za-z0-9_-]{43}$/.test(token) ? 'attente' : 'invalide')
  const [message, setMessage] = useState('')
  const [enCours, setEnCours] = useState(false)

  useEffect(() => {
    if (new URLSearchParams(search).has('token')) {
      const { pathname, search: query } = window.location
      window.history.replaceState(window.history.state, '', `${pathname}${query}#${route}`)
    }
  }, [search])

  const confirmer = async () => {
    if (!token || enCours) return
    setEnCours(true)
    try {
      await confirmNewsletter(token)
      setEtat('confirme')
    } catch (error) {
      if (error instanceof ApiError && error.status === 400) setEtat('invalide')
      else {
        setMessage(authErrorMessage(error))
        setEtat('erreur')
      }
    } finally {
      setEnCours(false)
    }
  }

  return (
    <div className="mx-auto max-w-xl px-4 py-6 sm:py-10">
      <h1 className="text-forest">Confirmer mon abonnement</h1>
      <div className="carte mt-5 flex flex-col gap-4 p-4 sm:p-6">
        {etat === 'attente' || etat === 'erreur' ? <>
          <p>Confirmez votre abonnement pour recevoir les nouvelles publications du CAPSC d’Arches directement par e-mail.</p>
          {etat === 'erreur' ? <Alert kind="erreur" title="Confirmation impossible">{message}</Alert> : null}
          <Button onClick={() => void confirmer()} disabled={enCours} className="w-full">
            <MailCheck aria-hidden="true" className="h-5 w-5" />
            {enCours ? 'Confirmation…' : 'Confirmer mon abonnement'}
          </Button>
        </> : null}
        {etat === 'confirme' ? (
          <div role="status">
            <Alert kind="succes" title="Abonnement confirmé">
              Vous recevrez les nouvelles publications par e-mail. Chaque e-mail contient un lien de désabonnement.
            </Alert>
          </div>
        ) : null}
        {etat === 'invalide' ? (
          <Alert kind="erreur" title="Lien invalide ou expiré">
            Ce lien a déjà servi ou n’est plus valable. Vous pouvez refaire une demande d’abonnement depuis le pied de page du site.
          </Alert>
        ) : null}
        <Link to="/" className="font-bold text-forest underline underline-offset-4">Retour à l’accueil</Link>
      </div>
    </div>
  )
}
