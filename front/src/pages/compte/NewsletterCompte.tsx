import { useState } from 'react'
import { Mail, MailCheck, MailX } from 'lucide-react'
import { authErrorMessage } from '../../lib/auth'
import { useResource } from '../../lib/community'
import { NewsletterPrivacyLink } from '../../components/content/NewsletterSignup'
import {
  NEWSLETTER_CASE_AIDE,
  NEWSLETTER_FERMEE,
  subscribeAccountNewsletter,
  unsubscribeAccountNewsletter,
  type AccountNewsletter,
} from '../../lib/newsletter'
import { Button } from '../../components/ui/form'
import { Alert, Badge, Skeleton } from '../../components/ui/feedback'
import { useToast } from '../../hooks/useToast'

const ETATS = {
  NONE: { label: 'Non abonné', badge: 'gris' },
  UNSUBSCRIBED: { label: 'Désabonné', badge: 'gris' },
  PENDING: { label: 'Confirmation en attente', badge: 'ocre' },
  ACTIVE: { label: 'Abonné', badge: 'vert' },
} as const

/**
 * Newsletter par e-mail (distincte des notifications internes du site).
 * L'abonnement ne devient actif qu'après confirmation depuis l'e-mail reçu à l'adresse du compte.
 */
export function NewsletterCompte() {
  const { toast } = useToast()
  const [version, setVersion] = useState(0)
  const { data, error } = useResource<AccountNewsletter>('/newsletter/me', true, { version })
  const [enCours, setEnCours] = useState(false)

  const agir = async (action: () => Promise<AccountNewsletter>, succes: string) => {
    setEnCours(true)
    try {
      await action()
      toast(succes)
      setVersion(v => v + 1)
    } catch (erreur) {
      toast(authErrorMessage(erreur), 'erreur')
    } finally {
      setEnCours(false)
    }
  }

  return (
    <section aria-labelledby="titre-newsletter">
      <h2 id="titre-newsletter" className="text-xl text-forest">Newsletter</h2>
      <p className="mt-1 text-[0.9375rem] text-mist">
        {NEWSLETTER_CASE_AIDE} Les notifications internes du site se règlent séparément.{' '}
        <NewsletterPrivacyLink />
      </p>
      {error ? <div className="mt-4"><Alert kind="erreur" title="Chargement impossible">{error}</Alert></div> : null}
      {!data && !error ? <Skeleton className="mt-4 h-28" /> : null}
      {data ? (
        <div className="mt-4 rounded-2xl border border-line bg-white p-5">
          <p className="flex flex-wrap items-center gap-3">
            <span className="font-bold">État :</span>
            <Badge variant={ETATS[data.status].badge}>{ETATS[data.status].label}</Badge>
          </p>
          <p className="mt-2 text-[0.9375rem] text-mist [overflow-wrap:anywhere]">Adresse utilisée : {data.email}</p>
          {data.status === 'PENDING' ? (
            <p className="mt-3" role="status">
              Un e-mail de confirmation a été envoyé à cette adresse. Ouvrez-le et confirmez votre abonnement
              dans les 48 heures. Vous pouvez demander un nouvel e-mail dans quelques minutes.
            </p>
          ) : null}
          {/* Inscriptions fermées : le désabonnement et l'annulation restent toujours possibles. */}
          {!data.available && data.status !== 'ACTIVE' ? <p className="mt-3">{NEWSLETTER_FERMEE}</p> : null}
          <div className="mt-4 flex flex-wrap gap-3 empty:hidden">
            {data.status === 'ACTIVE' ? (
              <Button variant="secondaire" disabled={enCours}
                onClick={() => void agir(unsubscribeAccountNewsletter, 'Vous êtes désabonné de la newsletter.')}>
                <MailX aria-hidden="true" className="h-5 w-5" />
                Me désabonner
              </Button>
            ) : data.available ? (
              <Button disabled={enCours}
                onClick={() => void agir(subscribeAccountNewsletter, 'Un e-mail de confirmation vous a été envoyé.')}>
                {data.status === 'PENDING' ? <Mail aria-hidden="true" className="h-5 w-5" /> : <MailCheck aria-hidden="true" className="h-5 w-5" />}
                {data.status === 'PENDING' ? 'Renvoyer l’e-mail de confirmation' : 'M’abonner'}
              </Button>
            ) : null}
            {data.status === 'PENDING' ? (
              <Button variant="blanc" disabled={enCours}
                onClick={() => void agir(unsubscribeAccountNewsletter, 'La demande d’abonnement est annulée.')}>
                Annuler la demande
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  )
}
