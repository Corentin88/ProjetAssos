import { revalidateSession, useCurrentUser } from '../../lib/auth'
import { useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Ban, Mail, Pencil, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react'
import type { Role } from '../../types'
import type { AdminAccount } from '../../lib/admin'
import {
  accountDisplay, adminError, apiRole, changeAccountRole, changeAccountStatus, deleteAccount, invitationError,
  resendInvitation, resetAccountAvatar, updateAccount,
} from '../../lib/admin'
import { useResource } from '../../lib/community'
import { fullName } from '../../lib/format'
import { formatDate } from '../../lib/format'
import { AdminPageHead } from '../../components/layout/AdminLayout'
import { Avatar } from '../../components/ui/misc'
import { Button, Field, Input } from '../../components/ui/form'
import { ConfirmDialog, Modal } from '../../components/ui/overlay'
import { Alert } from '../../components/ui/feedback'
import { useToast } from '../../hooks/useToast'
import { MethodeBadge, RoleBadge, StatutBadge } from '../../components/admin/AccountBadges'
import type { Compte } from '../../components/admin/AccountBadges'

const ROLE_LABELS: Record<Role, string> = {
  utilisateur: 'Utilisateur',
  administrateur: 'Administrateur',
}

/** Fiche utilisateur : modification, rôle (confirmation explicite §11),
 *  suspension, réactivation, suppression, avatar (§10, §11, §12, §13.2) */
export function UtilisateurDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const retour = listeOrigine(useLocation().state)
  const { toast } = useToast()
  const admin = useCurrentUser()
  const path = id ? `/users/${id}` : undefined
  const { data, error, refresh } = useResource<AdminAccount>(path, true)
  const user = data ? accountDisplay(data) : undefined
  const actionEnCours = useRef(false)
  const [envoi, setEnvoi] = useState(false)
  const [aEditer, setAEditer] = useState<Compte | null>(null)
  const [edition, setEdition] = useState({ prenom: '', nom: '', email: '' })
  const [erreurEdition, setErreurEdition] = useState('')
  const [roleCible, setRoleCible] = useState<Role | null>(null)
  const [aSuspendre, setASuspendre] = useState(false)
  const [aReactiver, setAReactiver] = useState(false)
  const [aSupprimer, setASupprimer] = useState(false)
  const [aAvatar, setAAvatar] = useState(false)
  const [aRenvoyer, setARenvoyer] = useState(false)
  const [renvoi, setRenvoi] = useState<{ kind: 'succes' | 'erreur'; message: string }>()

  if (!data && !error && path) return <p className="mx-auto max-w-3xl px-4 py-16" role="status">Chargement du compte…</p>

  if (!user || !path) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16">
        <Alert kind="erreur" title="Fiche utilisateur indisponible">
          <p>{error ?? 'Ce compte n’existe pas.'}</p>
        </Alert>
        <p className="mt-4">
          <Link to={retour} className="inline-flex min-h-[48px] items-center rounded-xl bg-forest px-6 font-bold text-white">
            Retour à la liste
          </Link>
        </p>
      </div>
    )
  }

  const estDernierAdmin = Boolean(user.isLastAdmin)
  const modifier = async (operation: () => Promise<unknown>, done: () => void, afficherErreur = (message: string) => toast(message, 'erreur'), shouldRefresh = true,
    messageErreur: (error: unknown) => string = adminError) => {
    if (actionEnCours.current) return
    actionEnCours.current = true
    setEnvoi(true)
    try {
      await operation()
      done()
      if (admin?.id === user.id) await revalidateSession()
      if (shouldRefresh) await refresh()
    } catch (error) { afficherErreur(messageErreur(error)) }
    finally { actionEnCours.current = false; setEnvoi(false) }
  }

  return (
    <>
      <AdminPageHead titre={`Fiche utilisateur : ${fullName(user)}`} description={`Compte créé le ${formatDate(user.createdAt)} — dernière activité le ${formatDate(user.lastActivityAt)}.`}>
        <Link to={retour} className={buttonClasses()}>
          <ArrowLeft aria-hidden="true" className="h-5 w-5" />
          Retour à la liste
        </Link>
      </AdminPageHead>

      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-8 md:px-8 lg:grid-cols-[20rem_1fr]">
        <aside className="rounded-2xl border border-line bg-white p-6" aria-label="Identité de l'utilisateur">
          <div className="flex flex-col items-center gap-4 text-center">
            <Avatar user={user} size="lg" />
            <div>
              <p className="text-xl font-bold">{fullName(user)}</p>
              <p className="break-all text-[0.9375rem] text-mist">{user.email}</p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <RoleBadge user={user} />
              <StatutBadge user={user} />
            </div>
            <MethodeBadge user={user} />
            <dl className="mt-2 w-full text-left text-[0.9375rem]">
              <div className="flex justify-between gap-3 rounded-lg bg-sand p-2">
                <dt className="font-bold">Commentaires publics</dt>
                <dd>{user.publicCommentCount ?? 0}</dd>
              </div>
              <div className="mt-2 flex justify-between gap-3 rounded-lg bg-sand p-2">
                <dt className="font-bold">Nouveau e-mail en attente</dt>
                <dd>{user.pendingEmail ?? '—'}</dd>
              </div>
            </dl>
          </div>
        </aside>

        <div className="flex flex-col gap-6">
          <section aria-labelledby="titre-actions" className="rounded-2xl border border-line bg-white p-6">
            <h2 id="titre-actions" className="text-xl text-forest">
              Actions autorisées
            </h2>
            <ul className="mt-4 grid gap-3 sm:grid-cols-2">
              <li>
                <Button
                  variant="secondaire"
                  className="w-full"
                  onClick={() => {
                    setAEditer(user)
                    setEdition({ prenom: user.prenom, nom: user.nom, email: user.email })
                    setErreurEdition('')
                  }}
                >
                  <Pencil aria-hidden="true" className="h-5 w-5" />
                  Modifier la fiche
                </Button>
              </li>
              <li>
                <Button
                  variant="secondaire"
                  className="w-full"
                  onClick={() => setRoleCible(user.role === 'administrateur' ? 'utilisateur' : 'administrateur')}
                  disabled={estDernierAdmin}
                >
                  <ShieldCheck aria-hidden="true" className="h-5 w-5" />
                  {user.role === 'administrateur' ? 'Rétrograder en utilisateur' : 'Promouvoir administrateur'}
                </Button>
              </li>
              {user.statut === 'actif' ? (
                <li>
                  <Button variant="secondaire" className="w-full" onClick={() => setASuspendre(true)} disabled={estDernierAdmin}>
                    <Ban aria-hidden="true" className="h-5 w-5" />
                    Suspendre le compte
                  </Button>
                </li>
              ) : (
                <li>
                  <Button variant="secondaire" className="w-full" onClick={() => setAReactiver(true)}>
                    <RotateCcw aria-hidden="true" className="h-5 w-5" />
                    Réactiver le compte
                  </Button>
                </li>
              )}
              {user.invitationPending && user.statut === 'actif' ? (
                <li className="sm:col-span-2">
                  <Button variant="secondaire" className="w-full" disabled={envoi} onClick={() => { setRenvoi(undefined); setARenvoyer(true) }}>
                    <Mail aria-hidden="true" className="h-5 w-5" />
                    Renvoyer l’invitation
                  </Button>
                </li>
              ) : null}
              <li>
                <Button variant="fantome" className="w-full" onClick={() => setAAvatar(true)}>
                  Avatar par défaut
                </Button>
              </li>
              <li className="sm:col-span-2">
                <Button variant="danger" className="w-full" onClick={() => setASupprimer(true)} disabled={estDernierAdmin}>
                  <Trash2 aria-hidden="true" className="h-5 w-5" />
                  Supprimer le compte
                </Button>
              </li>
            </ul>
            {renvoi ? (
              <div className="mt-4">
                <Alert kind={renvoi.kind === 'succes' ? 'succes' : 'erreur'} title={renvoi.kind === 'succes' ? 'Invitation renvoyée' : 'Invitation non renvoyée'}>
                  <p>{renvoi.message}</p>
                </Alert>
              </div>
            ) : null}
            {estDernierAdmin ? (
              <div className="mt-4">
                <Alert kind="attention" title="Dernier administrateur">
                  <p>
                    Ce compte est le dernier compte administrateur : il ne peut pas être supprimé
                    ni rétrogradé ni suspendu, afin de garantir qu'il existe toujours au moins un
                    administrateur.
                  </p>
                </Alert>
              </div>
            ) : null}
            {user.statut === 'suspendu' ? (
              <div className="mt-4">
                <Alert kind="info" title="Compte suspendu">
                  <p>
                    L'utilisateur a été déconnecté et ne peut plus se connecter
                    ni commenter. Les contenus publics du site restent accessibles comme pour un
                    visiteur, ses articles et commentaires existants sont conservés et son nom
                    continue d'apparaître sur ses commentaires.
                  </p>
                </Alert>
              </div>
            ) : null}
          </section>
        </div>
      </div>

      {/* Modification */}
      <Modal
        open={!!aEditer}
        onClose={() => setAEditer(null)}
        title="Modifier la fiche utilisateur"
        footer={
          <>
            <Button variant="blanc" onClick={() => setAEditer(null)}>
              Annuler
            </Button>
            <Button
              disabled={envoi}
              onClick={() => {
                if (!aEditer) return
                if (!edition.prenom.trim() || !edition.nom.trim() || !edition.email.trim()) {
                  setErreurEdition('Prénom, nom et adresse e-mail sont obligatoires.')
                  return
                }
                if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(edition.email.trim())) {
                  setErreurEdition("Le format de l'adresse e-mail n'est pas valide.")
                  return
                }
                let confirmation = { emailConfirmationRequested: false, emailConfirmationSent: false }
                void modifier(async () => {
                  confirmation = await updateAccount(user.id, {
                    firstName: edition.prenom, lastName: edition.nom,
                    email: edition.email.trim().toLowerCase() === aEditer.email ? undefined : edition.email.trim(),
                  })
                }, () => {
                  setAEditer(null)
                  if (confirmation.emailConfirmationRequested && !confirmation.emailConfirmationSent) {
                    toast('Fiche enregistrée. Le courriel de confirmation n’a pas été envoyé. Réessayez depuis la fiche.', 'erreur')
                  } else {
                    toast(confirmation.emailConfirmationSent ? 'Fiche enregistrée. Un lien de confirmation a été envoyé à la nouvelle adresse.' : 'Fiche enregistrée.')
                  }
                }, setErreurEdition)
              }}
            >
              Enregistrer
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {erreurEdition ? (
            <p role="alert" className="rounded-lg bg-brique-pale px-3 py-2 font-bold text-brique">
              {erreurEdition}
            </p>
          ) : null}
          <Field label="Prénom" htmlFor="ed-prenom" required>
            <Input id="ed-prenom" value={edition.prenom} onChange={(e) => setEdition({ ...edition, prenom: e.target.value })} />
          </Field>
          <Field label="Nom" htmlFor="ed-nom" required>
            <Input id="ed-nom" value={edition.nom} onChange={(e) => setEdition({ ...edition, nom: e.target.value })} />
          </Field>
          <Field
            label="Adresse e-mail"
            htmlFor="ed-email"
            required
            hint="La nouvelle adresse devra être validée par un courriel avant de devenir l'adresse principale."
          >
            <Input id="ed-email" type="email" disabled={user.invitationPending} value={edition.email} onChange={(e) => setEdition({ ...edition, email: e.target.value })} />
          </Field>
        </div>
      </Modal>

      {/* Changement de rôle : confirmation explicite (§11) */}
      <ConfirmDialog
        open={!!roleCible}
        onClose={() => setRoleCible(null)}
        onConfirm={() => {
          if (!roleCible) return
          const ownAccount = admin?.id === user.id
          return modifier(() => changeAccountRole(user.id, apiRole(user.role), apiRole(roleCible)), () => {
            setRoleCible(null)
            toast(ownAccount ? 'Rôle modifié. Reconnectez-vous pour continuer.' : 'Rôle modifié. La personne devra se reconnecter.')
          }, undefined, !ownAccount)
        }}
        title="Confirmer le changement de rôle"
        confirmLabel="Confirmer le changement de rôle"
      >
        <p>
          Vous modifiez le rôle de <strong>{fullName(user)}</strong> :
        </p>
        <p className="mt-2 rounded-xl bg-sand p-3">
          Rôle actuel : <strong>{user ? ROLE_LABELS[user.role] : ''}</strong>
          <br />
          Nouveau rôle : <strong>{roleCible ? ROLE_LABELS[roleCible] : ''}</strong>
        </p>
        <p className="mt-2">
          Un administrateur dispose de l'accès complet à l'administration. L'utilisateur sera
          notifié de ce changement de rôle et devra se reconnecter.
        </p>
      </ConfirmDialog>

      {/* Suspension (§10) */}
      <ConfirmDialog
        open={aSuspendre}
        onClose={() => setASuspendre(false)}
        onConfirm={() => modifier(() => changeAccountStatus(user.id, 'SUSPENDED'), () => {
          setASuspendre(false)
          toast("Compte suspendu. L'utilisateur a été déconnecté.")
        })}
        title="Suspendre ce compte ?"
        confirmLabel="Suspendre le compte"
      >
        <p>
          {fullName(user)} ne pourra plus se connecter, commenter ni utiliser les fonctionnalités
          réservées aux membres, et sera déconnecté immédiatement. Les contenus publics du
          site resteront accessibles comme pour un visiteur, et ses articles et commentaires
          existants seront conservés (son nom continuera d'apparaître sur ses commentaires).
          La réactivation est possible à tout moment.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={aReactiver}
        onClose={() => setAReactiver(false)}
        onConfirm={() => modifier(() => changeAccountStatus(user.id, 'ACTIVE'), () => {
          setAReactiver(false)
          toast('Compte réactivé.')
        })}
        title="Réactiver ce compte ?"
        confirmLabel="Réactiver le compte"
        destructive={false}
      >
        <p>
          {fullName(user)} pourra de nouveau se connecter, commenter et utiliser son espace
          personnel. Une notification sera envoyée dans son espace.
        </p>
      </ConfirmDialog>

      {/* Suppression (§12) */}
      <ConfirmDialog
        open={aSupprimer}
        onClose={() => setASupprimer(false)}
        onConfirm={() => modifier(() => deleteAccount(user.id), () => {
          setASupprimer(false)
          toast('Compte supprimé. Ses commentaires sont conservés avec un auteur anonymisé.')
          navigate(retour)
        }, undefined, false)}
        title="Supprimer définitivement ce compte ?"
        confirmLabel="Supprimer définitivement"
      >
        <p>
          Les données personnelles de {fullName(user)} et ses identifiants de connexion seront
          supprimés ; l'utilisateur ne pourra plus se connecter. Ses commentaires et réponses
          seront conservés pour préserver les discussions : leur auteur deviendra{' '}
          <strong>« Utilisateur supprimé »</strong> et aucune information permettant de
          l'identifier ne sera plus affichée.
        </p>
      </ConfirmDialog>

      {/* Renvoi d'invitation : compte actif dont le premier mot de passe reste à définir */}
      <ConfirmDialog
        open={aRenvoyer}
        busy={envoi}
        onClose={() => setARenvoyer(false)}
        onConfirm={() => {
          let validite = 1440
          return modifier(async () => {
            validite = (await resendInvitation(user.id))?.validityMinutes ?? validite
          }, () => {
            setARenvoyer(false)
            const duree = validite % 60 ? `${validite} minutes` : `${validite / 60} heures`
            const message = `Un nouveau lien a été envoyé à ${user.email}. Il est valable ${duree} et ne peut servir qu’une fois. Les liens envoyés précédemment ne fonctionnent plus.`
            setRenvoi({ kind: 'succes', message })
            toast('Invitation renvoyée.')
          }, (message) => {
            setARenvoyer(false)
            setRenvoi({ kind: 'erreur', message })
          }, true, invitationError)
        }}
        title="Renvoyer l’invitation ?"
        confirmLabel="Renvoyer l’invitation"
        destructive={false}
      >
        <p>
          Un nouveau lien d’activation sera envoyé à <strong>{user.email}</strong>. Les liens envoyés
          précédemment cesseront immédiatement de fonctionner. Aucun nouveau compte n’est créé.
        </p>
      </ConfirmDialog>

      {/* Avatar (§13.2) : retrait/remplacement par l'avatar par défaut */}
      <ConfirmDialog
        open={aAvatar}
        onClose={() => setAAvatar(false)}
        onConfirm={() => modifier(() => resetAccountAvatar(user.id), () => {
          setAAvatar(false)
          toast('Avatar par défaut rétabli.')
        })}
        title="Réinitialiser l'avatar ?"
        confirmLabel="Remplacer par l'avatar par défaut"
        destructive={false}
      >
        <p>
          L'avatar actuel sera retiré et remplacé par l'avatar par défaut du site. L'utilisateur
          pourra ensuite choisir lui-même un nouvel avatar.
        </p>
      </ConfirmDialog>
    </>
  )
}

/** Vue de la liste à retrouver (page, filtres), transmise par le lien d'ouverture de la fiche. */
function listeOrigine(state: unknown) {
  const from = (state as { from?: unknown } | null)?.from
  return typeof from === 'string' && /^\/admin\/utilisateurs(\?|$)/.test(from) ? from : '/admin/utilisateurs'
}

function buttonClasses() {
  return 'inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-line bg-white px-6 font-bold text-forest hover:bg-leaf-pale'
}
