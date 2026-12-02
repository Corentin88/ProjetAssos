import { Link, Navigate, useLocation } from 'react-router-dom'
import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { restoreSession, useAuthSession } from '../../lib/auth'
import type { RetourConnexion } from '../../lib/auth-return'
import { Alert } from '../ui/feedback'
import { Button } from '../ui/form'

function SessionEnAttente({ indisponible }: { indisponible: boolean }) {
  return (
    <div className="mx-auto max-w-3xl px-4 py-16">
      {indisponible ? (
        <Alert kind="erreur" title="Session indisponible">
          <p>Le serveur n’a pas pu vérifier votre session.</p>
          <Button className="mt-3" variant="secondaire" onClick={() => void restoreSession()}>Réessayer</Button>
        </Alert>
      ) : (
        <p role="status">Vérification de votre session…</p>
      )}
    </div>
  )
}

const lienSortie =
  'inline-flex min-h-[48px] items-center justify-center rounded-xl px-6 font-bold underline-offset-4 hover:underline'

/**
 * Page de refus d'accès à l'administration. Affichée hors de la mise en page d'administration :
 * elle fournit son propre repère principal, un titre de niveau 1 et des sorties vers des espaces
 * réellement accessibles (jamais vers une autre route protégée, pour éviter toute boucle).
 * Le contrôle qui fait foi reste celui de l'API (403 sur toutes les routes d'administration).
 */
function AccesAdministrationRefuse({ titre, children, espacePersonnel }: { titre: string; children: ReactNode; espacePersonnel: boolean }) {
  return (
    <main id="contenu-principal" tabIndex={-1} className="mx-auto max-w-3xl px-4 py-16 outline-none">
      <h1 className="text-3xl text-forest">{titre}</h1>
      <div className="mt-6">
        <Alert kind={espacePersonnel ? 'erreur' : 'attention'} title="Administration inaccessible">
          {children}
        </Alert>
      </div>
      <nav aria-label="Quitter cette page" className="mt-6 flex flex-wrap gap-3">
        <Link to="/" className={`${lienSortie} bg-forest text-white`}>Retour à l’accueil</Link>
        {espacePersonnel
          ? <Link to="/mon-compte" className={`${lienSortie} border border-line bg-white text-forest`}>Mon compte</Link>
          : <Link to="/contact" className={`${lienSortie} border border-line bg-white text-forest`}>Contacter l’association</Link>}
      </nav>
    </main>
  )
}

function useSessionProtegee() {
  const location = useLocation()
  const session = useAuthSession()
  const accountId = useRef<string>()
  useEffect(() => {
    if (session.user) accountId.current = session.user.id
  }, [session.user])
  const retour: RetourConnexion = {
    from: location.pathname + location.search + location.hash,
    accountId: accountId.current,
  }
  return { ...session, retour }
}

/** Protection des routes nécessitant une session (§2). */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { status, user: sessionUser, signingOut, retour } = useSessionProtegee()

  if (signingOut && !sessionUser) return null
  if (status !== 'ready') return <SessionEnAttente indisponible={status === 'unavailable'} />
  if (!sessionUser) {
    return <Navigate to="/connexion" state={retour} replace />
  }
  // Compte suspendu : les sessions sont invalidées (§10)
  if (sessionUser.statut === 'suspendu') {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16">
        <Alert kind="attention" title="Votre compte est suspendu">
          <p>
            L'accès à l'espace personnel est désactivé. Les contenus publics du site restent
            accessibles en lecture. Pour plus d'informations, contactez l'association via le
            formulaire de contact.
          </p>
        </Alert>
      </div>
    )
  }
  return <>{children}</>
}

/** Protection des routes d'administration (§2.3) */
export function RequireAdmin({ children }: { children: ReactNode }) {
  const { status, user: sessionUser, signingOut, retour } = useSessionProtegee()

  if (signingOut && !sessionUser) return null
  if (status !== 'ready') return <SessionEnAttente indisponible={status === 'unavailable'} />
  if (!sessionUser) {
    return <Navigate to="/connexion" state={retour} replace />
  }
  if (sessionUser.statut === 'suspendu') {
    // Un compte suspendu n'a plus accès à son espace personnel : seules les pages publiques sont proposées.
    return (
      <AccesAdministrationRefuse titre="Votre compte est suspendu" espacePersonnel={false}>
        <p>L'accès à l'administration est désactivé pour les comptes suspendus.</p>
      </AccesAdministrationRefuse>
    )
  }
  if (sessionUser.role !== 'administrateur') {
    return (
      <AccesAdministrationRefuse titre="Accès réservé aux administrateurs" espacePersonnel>
        <p>
          Votre compte ne dispose pas du rôle « Administrateur ». Si vous pensez qu'il s'agit
          d'une erreur, contactez le bureau de l'association.
        </p>
      </AccesAdministrationRefuse>
    )
  }
  return <>{children}</>
}
