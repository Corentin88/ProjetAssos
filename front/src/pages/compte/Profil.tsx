import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Camera, CheckCircle2, Info } from 'lucide-react'
import type { Avatar as AvatarSpec, PublicNameFormat } from '../../types'
import { authErrorMessage, requestEmailChange, updateAvatar, updateProfile, updatePublicName, uploadAvatar, useCurrentUser } from '../../lib/auth'
import { imageAccept, imageFileError, imageMaxMiB } from '../../lib/imageFiles'
import { publicNameOptions } from '../../lib/publicName'
import { AVATAR_COLOR_NAMES, Avatar } from '../../components/ui/misc'
import { Button, Field, Input, Select } from '../../components/ui/form'
import { Alert } from '../../components/ui/feedback'
import { useToast } from '../../hooks/useToast'
import { validateEmail } from '../../hooks/common'

/** Section Profil (§13.1) : prénom, nom, avatar, adresse e-mail (procédure
 *  §8), mot de passe (via Sécurité). Rôle, date de création et statut
 *  consultables mais non modifiables. */
export function Profil() {
  const { toast } = useToast()
  const user = useCurrentUser()
  const [valeurs, setValeurs] = useState({ prenom: user?.prenom ?? '', nom: user?.nom ?? '' })
  const [erreurs, setErreurs] = useState<Record<string, string>>({})
  const [nouvelEmail, setNouvelEmail] = useState('')
  const [errEmail, setErrEmail] = useState('')
  const [enCours, setEnCours] = useState(false)
  const [fichierAvatar, setFichierAvatar] = useState<File>()
  const [photoGoogleEnEchec, setPhotoGoogleEnEchec] = useState<string>()
  const [publicFormat, setPublicFormat] = useState<PublicNameFormat>()

  if (!user) return null
  const currentFormat = user.publicNameFormat ?? 'INITIAL'
  const chosenFormat = publicFormat ?? currentFormat
  const publicOptions = publicNameOptions(user.prenom, user.nom)

  const couleurParDefaut = user.avatar.colorIndex ?? 0
  const initiales = `${user.prenom.charAt(0)}${user.nom.charAt(0)}`.toUpperCase()
  const avatarsPredefinis: AvatarSpec[] = [0, 1, 2, 3, 4, 5].map((i) => ({
    type: 'initiales',
    colorIndex: i,
  }))
  const avatarDefaut: AvatarSpec = { type: 'defaut' }
  const choisirAvatar = async (avatar: AvatarSpec) => {
    setEnCours(true)
    try {
      await updateAvatar(avatar)
      toast(avatar.type === 'defaut' ? 'Votre avatar par défaut a été rétabli.' : 'Votre avatar a été mis à jour.')
    } catch (error) {
      toast(authErrorMessage(error), 'erreur')
    } finally {
      setEnCours(false)
    }
  }

  return (
    <div className="grid gap-8 lg:grid-cols-2">
      {/* Identité + avatar */}
      <section aria-labelledby="titre-identite" className="rounded-2xl border border-line bg-white p-6">
        <h2 id="titre-identite" className="text-xl text-forest">
          Mes informations
        </h2>
        <form
          className="mt-5 flex flex-col gap-5"
          onSubmit={async (e) => {
            e.preventDefault()
            if (enCours) return
            const errs: Record<string, string> = {}
            if (!valeurs.prenom.trim()) errs.prenom = 'Le prénom est obligatoire.'
            if (!valeurs.nom.trim()) errs.nom = 'Le nom est obligatoire.'
            if (Object.keys(errs).length) {
              setErreurs(errs)
              return
            }
            setEnCours(true)
            try {
              await updateProfile(valeurs.prenom.trim(), valeurs.nom.trim())
              toast('Vos informations ont été enregistrées.')
            } catch (error) {
              toast(authErrorMessage(error), 'erreur')
            } finally {
              setEnCours(false)
            }
          }}
          noValidate
        >
          <Field label="Prénom" htmlFor="p-prenom" required error={erreurs.prenom}>
            <Input
              id="p-prenom"
              value={valeurs.prenom}
              onChange={(e) => {
                setValeurs((v) => ({ ...v, prenom: e.target.value }))
                setErreurs((er) => ({ ...er, prenom: '' }))
              }}
              invalid={!!erreurs.prenom}
              describedBy={erreurs.prenom ? 'p-prenom-err' : undefined}
            />
          </Field>
          <Field label="Nom" htmlFor="p-nom" required error={erreurs.nom}>
            <Input
              id="p-nom"
              value={valeurs.nom}
              onChange={(e) => {
                setValeurs((v) => ({ ...v, nom: e.target.value }))
                setErreurs((er) => ({ ...er, nom: '' }))
              }}
              invalid={!!erreurs.nom}
              describedBy={erreurs.nom ? 'p-nom-err' : undefined}
            />
          </Field>
          <Button type="submit" disabled={enCours}>Enregistrer mes informations</Button>
        </form>
      </section>

      <section aria-labelledby="titre-nom-public" className="rounded-2xl border border-line bg-white p-6">
        <h2 id="titre-nom-public" className="text-xl text-forest">Identité publique</h2>
        <form className="mt-4 flex flex-col items-start gap-3" onSubmit={async event => {
          event.preventDefault()
          if (enCours || chosenFormat === currentFormat) return
          setEnCours(true)
          try {
            await updatePublicName(chosenFormat)
            setPublicFormat(undefined)
            toast('Votre nom public préféré a été enregistré.')
          } catch (error) {
            toast(authErrorMessage(error), 'erreur')
          } finally {
            setEnCours(false)
          }
        }}>
          <Field label="Nom public préféré" htmlFor="profil-nom-public">
            <Select id="profil-nom-public" value={chosenFormat} disabled={enCours}
              onChange={event => setPublicFormat(event.target.value as PublicNameFormat)}>
              <option value="FULL">{publicOptions.FULL}</option>
              <option value="INITIAL">{publicOptions.INITIAL}</option>
              {user.role === 'administrateur' && <option value="ADMIN">Admin</option>}
            </Select>
          </Field>
          <p className="text-sm text-mist">Utilisé sur votre profil et pour vos nouvelles contributions publiques.</p>
          <Button type="submit" disabled={enCours || chosenFormat === currentFormat}>Enregistrer le nom public</Button>
        </form>
      </section>

      {/* Avatar (§13.2) */}
      <section aria-labelledby="titre-avatar" className="rounded-2xl border border-line bg-white p-6">
        <h2 id="titre-avatar" className="text-xl text-forest">
          Mon avatar
        </h2>
        <p className="mt-2 text-[0.9375rem] text-mist">
          Choisissez la photo ou l’avatar affiché sur votre profil.
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-4">
          <Avatar user={user} size="lg" />
          <fieldset disabled={enCours}>
            <legend className="mb-2 font-bold">Avatars disponibles</legend>
            <ul className="flex flex-wrap gap-3">
              {avatarsPredefinis.map((av, i) => (
                <li key={i}>
                  <button
                    type="button"
                    onClick={() => void choisirAvatar(av)}
                    // Le nom accessible reprend les initiales visibles (critère 2.5.3) et distingue chaque choix par sa couleur.
                    aria-label={`${initiales} sur fond ${AVATAR_COLOR_NAMES[i]}, avatar prédéfini ${i + 1}`}
                    aria-pressed={user.avatar.type === 'initiales' && couleurParDefaut === i}
                    className={`inline-grid h-14 w-14 place-items-center rounded-full border-4 ${
                      user.avatar.type === 'initiales' && couleurParDefaut === i
                        ? 'border-ocre'
                        : 'border-transparent'
                    }`}
                  >
                    <Avatar user={{ ...user, avatar: av }} size="sm" />
                  </button>
                </li>
              ))}
              {user.hasPersonalAvatar && (
                <li>
                  <Button variant="secondaire" aria-pressed={user.avatar.type === 'image'}
                    onClick={() => void choisirAvatar({ type: 'image' })}>
                    <Camera aria-hidden="true" className="h-5 w-5" />
                    Ma photo personnelle
                  </Button>
                </li>
              )}
              {user.googleAvatar && user.googleAvatar !== photoGoogleEnEchec && (
                <li>
                  <Button variant="secondaire" aria-pressed={user.avatar.type === 'google'}
                    onClick={() => void choisirAvatar({ type: 'google' })}>
                    <img src={user.googleAvatar} alt="" referrerPolicy="no-referrer"
                      className="h-7 w-7 rounded-full object-cover"
                      onError={() => setPhotoGoogleEnEchec(user.googleAvatar)} />
                    Photo Google
                  </Button>
                </li>
              )}
              <li>
                <button
                  type="button"
                  onClick={() => void choisirAvatar(avatarDefaut)}
                  aria-pressed={user.avatar.type === 'defaut'}
                  className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 font-bold ${
                    user.avatar.type === 'defaut' ? 'border-ocre text-ocre-dark' : 'border-line text-forest'
                  }`}
                >
                  <Camera aria-hidden="true" className="h-5 w-5" />
                  Avatar par défaut
                </button>
              </li>
            </ul>
          </fieldset>
        </div>
        {user.authMethods.includes('google') && (!user.googleAvatar || user.googleAvatar === photoGoogleEnEchec) && (
          <p role="status" className="mt-3 text-mist">La photo Google est indisponible. Vous pouvez choisir un autre avatar.</p>
        )}
        <form className="mt-5 flex flex-col items-start gap-3" onSubmit={async event => {
          event.preventDefault()
          if (!fichierAvatar || enCours) return
          const invalide = imageFileError(fichierAvatar, imageMaxMiB.avatar)
          if (invalide) {
            toast(invalide, 'erreur')
            return
          }
          const form = event.currentTarget
          setEnCours(true)
          try {
            await uploadAvatar(fichierAvatar)
            form.reset()
            setFichierAvatar(undefined)
            toast('Votre image personnelle a été enregistrée.')
          } catch (error) {
            toast(authErrorMessage(error), 'erreur')
          } finally {
            setEnCours(false)
          }
        }}>
          <Field label="Image personnelle" htmlFor="profil-avatar"
            hint={`Image fixe JPEG, PNG, WebP, AVIF ou GIF — ${imageMaxMiB.avatar} Mio maximum. Les images animées ne sont pas acceptées.`}>
            <Input id="profil-avatar" type="file" accept={imageAccept} disabled={enCours}
              onChange={event => setFichierAvatar(event.target.files?.[0])} />
          </Field>
          <Button type="submit" variant="secondaire" disabled={enCours || !fichierAvatar}>Importer mon image</Button>
        </form>
      </section>

      {/* Adresse e-mail (§8) */}
      <section aria-labelledby="titre-email" className="rounded-2xl border border-line bg-white p-6">
        <h2 id="titre-email" className="text-xl text-forest">
          Adresse e-mail
        </h2>
        <p className="mt-2">
          Adresse actuelle : <strong>{user.email}</strong>
        </p>
        {user.pendingEmail ? (
          <div className="mt-4">
            <Alert kind="attention" title="Nouvelle adresse en attente de validation">
              <p>
                Un courriel de validation a été envoyé à <strong>{user.pendingEmail}</strong>.
                Tant que la nouvelle adresse n'est pas validée, l'ancienne reste active et vous
                pouvez continuer à utiliser votre compte normalement.
              </p>
            </Alert>
          </div>
        ) : null}
        <form
          className="mt-5 flex flex-col gap-4"
          onSubmit={async (e) => {
            e.preventDefault()
            if (enCours) return
            const err = validateEmail(nouvelEmail)
            if (err) {
              setErrEmail(err)
              return
            }
            if (nouvelEmail.trim().toLowerCase() === user.email.toLowerCase()) {
              setErrEmail('Cette adresse est déjà votre adresse actuelle.')
              return
            }
            setErrEmail('')
            setEnCours(true)
            try {
              await requestEmailChange(nouvelEmail)
              setNouvelEmail('')
              toast('Un courriel de validation a été envoyé à la nouvelle adresse.')
            } catch (error) {
              setErrEmail(authErrorMessage(error))
            } finally {
              setEnCours(false)
            }
          }}
          noValidate
        >
          <Field
            label="Nouvelle adresse e-mail"
            htmlFor="p-email"
            required
            error={errEmail}
            hint="La modification ne prendra effet qu'après validation du courriel envoyé à la nouvelle adresse."
          >
            <Input
              id="p-email"
              type="email"
              value={nouvelEmail}
              onChange={(e) => {
                setNouvelEmail(e.target.value)
                setErrEmail('')
              }}
              invalid={!!errEmail}
              describedBy={errEmail ? 'p-email-err' : undefined}
            />
          </Field>
          <Button type="submit" variant="secondaire" disabled={enCours}>
            Demander le changement d'adresse
          </Button>
        </form>
        <p className="mt-4 text-[0.9375rem] text-mist">
          Pour modifier votre mot de passe, rendez-vous dans la section{' '}
          <Link to="/mon-compte/securite" className="font-bold text-forest underline underline-offset-4">
            Sécurité et connexion
          </Link>
          .
        </p>
      </section>

      {/* Informations consultables (§13.1) */}
      <section aria-labelledby="titre-infos" className="rounded-2xl border border-line bg-white p-6">
        <h2 id="titre-infos" className="text-xl text-forest">
          Informations de mon compte
        </h2>
        <dl className="mt-4 flex flex-col gap-3 text-[1.0625rem]">
          <div className="flex justify-between gap-4 rounded-xl bg-sand p-3">
            <dt className="font-bold">Rôle</dt>
            <dd>{user.role === 'administrateur' ? 'Administrateur' : 'Utilisateur'}</dd>
          </div>
          <div className="flex justify-between gap-4 rounded-xl bg-sand p-3">
            <dt className="font-bold">Statut du compte</dt>
            <dd>{user.statut === 'actif' ? 'Actif' : 'Suspendu'}</dd>
          </div>
          <div className="flex justify-between gap-4 rounded-xl bg-sand p-3">
            <dt className="font-bold">Date de création</dt>
            <dd>{new Date(user.createdAt).toLocaleDateString('fr-FR')}</dd>
          </div>
          <div className="flex justify-between gap-4 rounded-xl bg-sand p-3">
            <dt className="font-bold">Méthodes de connexion</dt>
            <dd>
              {user.authMethods
                .map((m) => (m === 'motdepasse' ? 'Mot de passe' : 'Google'))
                .join(', ')}
            </dd>
          </div>
        </dl>
        <p className="mt-4 flex items-start gap-2 text-[0.9375rem] text-mist">
          <Info aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
          <span>
            Pour voir les appareils connectés à votre compte ou les déconnecter, ouvrez{' '}
            <Link to="/mon-compte/securite" className="font-bold text-forest underline underline-offset-4">
              Mes appareils et connexions
            </Link>{' '}
            dans Sécurité et connexion. Un avatar du site peut être retiré par un administrateur, qui ne
            choisit jamais une identité à votre place.
          </span>
        </p>
        {user.avatar.type === 'image' ? (
          <div className="mt-2 text-[0.9375rem]">
            <p>Image personnelle actuelle</p>
            <Avatar user={user} size="lg" className="mt-2" />
          </div>
        ) : null}
        <p className="mt-4">
          <CheckCircle2 aria-hidden="true" className="mr-1 inline h-5 w-5 text-leaf" />
          Ces informations alimentent votre{' '}
          <Link to="/profil/moi" className="font-bold underline underline-offset-4">
            profil public
          </Link>{' '}
          (prénom, initiale du nom, date d'inscription).
        </p>
      </section>
    </div>
  )
}
