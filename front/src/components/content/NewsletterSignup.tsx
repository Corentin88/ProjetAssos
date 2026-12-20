import { useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { Mail, Send } from 'lucide-react'
import { ApiError, authErrorMessage } from '../../lib/auth'
import {
  NEWSLETTER_DEMANDE_ENREGISTREE, NEWSLETTER_DESABONNEMENT, NEWSLETTER_INVITATION, NEWSLETTER_INVITATION_COURTE, subscribeNewsletter,
} from '../../lib/newsletter'
import { validateEmail } from '../../hooks/common'

/**
 * Lien vers la politique de confidentialité, placé dans le texte d'aide de chaque point de collecte de la
 * newsletter (information au moment de la collecte, RGPD art. 13). HashRouter utilise déjà le fragment de
 * l'URL pour la route : le lien mène au début de la page, où la rubrique Newsletter est annoncée.
 */
export function NewsletterPrivacyLink({ className = '' }: { className?: string }) {
  return (
    <Link to="/confidentialite" className={`underline underline-offset-4 ${className}`}>
      Vos données et la newsletter
    </Link>
  )
}

/**
 * Abonnement à la newsletter sans compte (double opt-in) : seule l'adresse e-mail est demandée.
 * Composant unique, utilisé en bas de l'accueil (variante claire) et dans le pied de page (sombre).
 * La variante sombre est compacte : elle s'insère dans la première colonne du pied de page, sous le
 * titre de l'association (d'où un titre de niveau 3), avec le texte court et un formulaire empilé.
 * Le message de réussite est identique que l'adresse soit nouvelle ou déjà abonnée.
 */
export function NewsletterSignup({ variant = 'clair', title = 'Newsletter' }: { variant?: 'clair' | 'sombre'; title?: string }) {
  const id = useId()
  const [email, setEmail] = useState('')
  const [erreur, setErreur] = useState('')
  const [message, setMessage] = useState('')
  const [enCours, setEnCours] = useState(false)
  const sombre = variant === 'sombre'

  const soumettre = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (enCours) return
    const invalide = validateEmail(email)
    if (invalide) {
      setErreur(invalide)
      setMessage('')
      event.currentTarget.querySelector('input')?.focus()
      return
    }
    setErreur('')
    setEnCours(true)
    try {
      await subscribeNewsletter(email.trim())
      setMessage(NEWSLETTER_DEMANDE_ENREGISTREE)
      setEmail('')
    } catch (error) {
      setErreur(error instanceof ApiError && error.status === 503
        ? 'L’abonnement est momentanément indisponible. Réessayez plus tard.'
        : authErrorMessage(error))
    } finally {
      setEnCours(false)
    }
  }

  const champ = `${id}-email`
  const Titre = sombre ? 'h3' : 'h2'
  return (
    <section aria-labelledby={`${id}-titre`} className={sombre
      ? 'mt-4 max-w-md'
      : 'rounded-2xl border border-line bg-white px-5 py-6 sm:px-7'}>
      <Titre id={`${id}-titre`} className={`flex items-center gap-2 font-bold ${sombre ? 'text-base' : 'text-2xl text-forest'}`}>
        <Mail aria-hidden="true" className="h-5 w-5 shrink-0" />
        {title}
      </Titre>
      <p id={`${id}-aide`} className={sombre ? 'mt-1 text-base text-white/85' : 'mt-2 max-w-2xl text-base text-bark'}>
        {sombre ? <>{NEWSLETTER_INVITATION_COURTE} {NEWSLETTER_DESABONNEMENT}</> : NEWSLETTER_INVITATION}{' '}
        <NewsletterPrivacyLink className={sombre ? 'text-white' : 'font-bold text-forest'} />
      </p>
      {/* Champ et bouton de même hauteur, alignés sur leur bord inférieur (l'étiquette reste au-dessus du champ) ;
          les messages sont hors du formulaire et ne décalent pas l'alignement. */}
      <form onSubmit={soumettre} noValidate aria-label={title} className={sombre
        ? 'mt-3 flex flex-wrap items-end gap-2'
        : 'mt-4 flex flex-col gap-3 sm:flex-row sm:items-end'}>
        <div className={sombre ? 'min-w-0 flex-[1_1_12rem]' : 'flex-1'}>
          <label htmlFor={champ} className={`mb-1 block font-bold ${sombre ? 'text-white' : ''}`}>Votre adresse e-mail</label>
          <input
            id={champ}
            type="email"
            autoComplete="email"
            inputMode="email"
            maxLength={254}
            value={email}
            onChange={event => {
              setEmail(event.target.value)
              setErreur('')
            }}
            aria-invalid={erreur ? true : undefined}
            aria-describedby={`${id}-aide${erreur ? ` ${id}-erreur` : ''}`}
            className={`block w-full rounded-xl border bg-white px-4 py-0 text-[1.0625rem] text-bark ${sombre ? 'h-11' : 'h-12'} ${erreur ? 'border-brique' : 'border-controle focus:border-forest'}`}
          />
        </div>
        <button
          type="submit"
          disabled={enCours}
          className={`inline-flex shrink-0 items-center justify-center gap-2 rounded-xl px-5 font-bold disabled:opacity-60 ${sombre
            ? 'h-11 border border-white/60 bg-forest text-white hover:bg-forest-light'
            : 'h-12 bg-forest text-white hover:bg-forest-light'}`}
        >
          <Send aria-hidden="true" className="h-5 w-5" />
          {enCours ? 'Envoi…' : 'M’abonner'}
        </button>
      </form>
      {erreur && <p id={`${id}-erreur`} role="alert" className="mt-3 rounded-lg bg-brique-pale px-3 py-2 font-bold text-brique">{erreur}</p>}
      <p role="status" className={`mt-3 empty:hidden ${sombre ? 'text-white' : 'font-bold text-forest'}`}>{message}</p>
    </section>
  )
}
