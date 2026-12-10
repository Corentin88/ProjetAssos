import type { accountDisplay } from '../../lib/admin'
import { Badge } from '../ui/feedback'

/** Compte tel qu'affiché dans la liste et la fiche d'administration des utilisateurs. */
export type Compte = ReturnType<typeof accountDisplay>

export function MethodeBadge({ user }: { user: Compte }) {
  return (
    <span className="flex flex-wrap justify-center gap-1.5">
      {user.authMethods.includes('motdepasse') ? (
        <Badge variant="gris">Mot de passe</Badge>
      ) : null}
      {user.authMethods.includes('google') ? (
        <Badge variant="gris">Google</Badge>
      ) : null}
      {user.invitationPending ? (
        // §3.1 : compte créé par un administrateur — l'utilisateur n'a pas
        // encore défini son mot de passe via le lien d'invitation
        <Badge variant="ocre">Invitation en attente — mot de passe non défini</Badge>
      ) : null}
    </span>
  )
}

export function RoleBadge({ user }: { user: Compte }) {
  return user.role === 'administrateur' ? (
    <Badge variant="vert">Administrateur</Badge>
  ) : (
    <Badge variant="gris">Utilisateur</Badge>
  )
}

export function StatutBadge({ user }: { user: Compte }) {
  return user.statut === 'actif' ? (
    <Badge variant="vert">Actif</Badge>
  ) : (
    <Badge variant="rouge">Suspendu</Badge>
  )
}
