import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { UserPlus, Users } from 'lucide-react'
import type { Role } from '../../types'
import type { AccountPage } from '../../lib/admin'
import { accountDisplay, adminError, apiRole, inviteAccount } from '../../lib/admin'
import { fullName } from '../../lib/format'
import { formatDate } from '../../lib/format'
import { AdminPageHead } from '../../components/layout/AdminLayout'
import { useDebouncedSearch, useListParams, usePagedResource } from '../../hooks/useAdminList'
import { ListPagination, PageSizeField } from '../../components/ui/nav'
import { Avatar } from '../../components/ui/misc'
import { EmptyState } from '../../components/ui/feedback'
import { Button, Field, FilterBar, FilterField, Input, Select } from '../../components/ui/form'
import { Modal } from '../../components/ui/overlay'
import { Alert } from '../../components/ui/feedback'
import { useToast } from '../../hooks/useToast'
import { MethodeBadge, RoleBadge, StatutBadge } from '../../components/admin/AccountBadges'

type FiltreStatut = '' | 'actif' | 'suspendu'
type FiltreRole = '' | 'utilisateur' | 'administrateur'

/** Gestion des utilisateurs (§38) : liste, filtres et création. La fiche est dans UtilisateurDetail.tsx. */
export function UtilisateursAdmin() {
  const { params, setParam, page, limit, origin } = useListParams()
  const { toast } = useToast()
  const [envoi, setEnvoi] = useState(false)

  const recherche = (params.get('q') ?? '').slice(0, 255)
  const role = params.get('role') ?? ''
  const filtreRole: FiltreRole = role === 'utilisateur' || role === 'administrateur' ? role : ''
  const statut = params.get('statut') ?? ''
  const filtreStatut: FiltreStatut = statut === 'actif' || statut === 'suspendu' ? statut : ''
  const rechercheAppliquee = useDebouncedSearch(recherche)
  const query = new URLSearchParams({ page: String(page), limit: String(limit) })
  if (rechercheAppliquee.applied) query.set('q', rechercheAppliquee.applied)
  if (filtreRole) query.set('role', apiRole(filtreRole))
  if (filtreStatut) query.set('status', filtreStatut === 'actif' ? 'ACTIVE' : 'SUSPENDED')
  const { data, shown, error, refresh } = usePagedResource<AccountPage>(
    rechercheAppliquee.pending ? undefined : `/users?${query}`, page, setParam,
  )
  const [creationOuverte, setCreationOuverte] = useState(false)
  const [nouveau, setNouveau] = useState({ prenom: '', nom: '', email: '', role: 'utilisateur' as Role })
  const [erreurs, setErreurs] = useState<Record<string, string>>({})

  // Recherche, filtres et tri (nom, prénom) sont appliqués par l'API avant la pagination.
  const utilisateurs = useMemo(() => (data?.accounts ?? []).map(accountDisplay), [data])
  const pagination = (label: string, position: 'haut' | 'bas') => <ListPagination info={error ? undefined : shown}
    count={shown?.accounts.length ?? 0} noun="Comptes" label={label} onPageChange={number => setParam('page', String(number))}
    anchorId={position === 'haut' ? 'comptes-debut' : undefined} returnTo={position === 'bas' ? 'comptes-debut' : undefined} />

  const soumettreCreation = async (e: React.FormEvent) => {
    e.preventDefault()
    const errs: Record<string, string> = {}
    if (!nouveau.prenom.trim()) errs.prenom = 'Le prénom est obligatoire.'
    if (!nouveau.nom.trim()) errs.nom = 'Le nom est obligatoire.'
    if (!nouveau.email.trim()) errs.email = "L'adresse e-mail est obligatoire."
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(nouveau.email.trim()))
      errs.email = "Le format de l'adresse e-mail n'est pas valide."
    if (Object.keys(errs).length) {
      setErreurs(errs)
      return
    }
    if (envoi) return
    setEnvoi(true)
    try {
      await inviteAccount({ firstName: nouveau.prenom, lastName: nouveau.nom, email: nouveau.email.trim(), role: apiRole(nouveau.role) })
      await refresh()
    } catch (error) { setErreurs({ serveur: adminError(error) }); return }
    finally { setEnvoi(false) }
    setCreationOuverte(false)
    setNouveau({ prenom: '', nom: '', email: '', role: 'utilisateur' })
    toast(
      `Compte créé. L'utilisateur recevra un courriel avec un lien temporaire sécurisé pour définir lui-même son mot de passe : l'administrateur ne définit jamais le mot de passe.`,
    )
  }

  return (
    <>
      <AdminPageHead
        titre="Utilisateurs"
        description="Gérez les comptes : rôles, suspension, réactivation et suppression. Le site conserve toujours au moins un administrateur."
      >
        <Button onClick={() => setCreationOuverte(true)}>
          <UserPlus aria-hidden="true" className="h-5 w-5" />
          Créer un compte
        </Button>
      </AdminPageHead>

      <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
        <FilterBar label="Filtrer les comptes">
          <FilterField label="Rechercher" htmlFor="u-recherche">
            <Input
              id="u-recherche"
              type="search"
              maxLength={255}
              value={recherche}
              placeholder="Nom ou adresse e-mail"
              onChange={(e) => setParam('q', e.target.value)}
            />
          </FilterField>
          <FilterField label="Rôle" htmlFor="u-role">
            <Select id="u-role" value={filtreRole} onChange={(e) => setParam('role', e.target.value)}>
              <option value="">Tous les rôles</option>
              <option value="utilisateur">Utilisateur</option>
              <option value="administrateur">Administrateur</option>
            </Select>
          </FilterField>
          <FilterField label="Statut" htmlFor="u-statut">
            <Select id="u-statut" value={filtreStatut} onChange={(e) => setParam('statut', e.target.value)}>
              <option value="">Tous les statuts</option>
              <option value="actif">Actif</option>
              <option value="suspendu">Suspendu</option>
            </Select>
          </FilterField>
          <PageSizeField id="u-taille" label="Comptes par page" value={limit} onChange={size => setParam('taille', size)} />
        </FilterBar>

        <p className="mt-4 text-mist">
          {shown ? `${shown.total} compte${shown.total > 1 ? 's' : ''} sur ${shown.totals.tous}` : ''}
        </p>

        {pagination('Pagination des comptes, en haut', 'haut')}
        {error ? <Alert kind="erreur" title="Comptes indisponibles">{error}</Alert>
          : !data ? <p role="status">Chargement des comptes…</p>
          : utilisateurs.length === 0 ? (
          <div className="mt-4">
            <EmptyState icon={Users} title="Aucun utilisateur trouvé" description="Aucun compte ne correspond aux filtres actuels." />
          </div>
        ) : (
          <>
            {/* Tableau à partir de 768 px. « relative » contient les textes masqués (sr-only, positionnés en absolu)
                dans la zone défilante : sans lui, ils élargissaient toute la page. Seul ce conteneur défile. */}
            <div className="scrollzone relative mt-6 hidden overflow-x-auto rounded-2xl border border-line bg-white md:block"
              role="region" aria-label="Liste des comptes, défilement horizontal possible" tabIndex={0}>
              <table className="w-full min-w-[960px] border-collapse text-left text-[1rem]">
                <caption className="sr-only">Liste des comptes utilisateurs</caption>
                <thead>
                  <tr className="border-b border-line bg-sand">
                    <th scope="col" className="px-4 py-3">Utilisateur</th>
                    <th scope="col" className="px-4 py-3">E-mail</th>
                    <th scope="col" className="px-4 py-3">Rôle</th>
                    <th scope="col" className="px-4 py-3">Connexion</th>
                    <th scope="col" className="px-4 py-3">Créé le</th>
                    <th scope="col" className="px-4 py-3">Dernière activité</th>
                    <th scope="col" className="px-4 py-3">Statut</th>
                    <th scope="col" className="px-4 py-3">Fiche</th>
                  </tr>
                </thead>
                <tbody>
                  {utilisateurs.map((u) => (
                    <tr key={u.id} className="border-b border-line">
                      <td className="px-4 py-3">
                        <span className="flex items-center gap-3">
                          <Avatar user={u} size="sm" />
                          <span className="font-bold">{fullName(u)}</span>
                        </span>
                      </td>
                      <td className="min-w-[14rem] px-4 py-3 [overflow-wrap:anywhere]">{u.email}</td>
                      <td className="px-4 py-3"><RoleBadge user={u} /></td>
                      <td className="px-4 py-3"><MethodeBadge user={u} /></td>
                      <td className="px-4 py-3">{formatDate(u.createdAt)}</td>
                      <td className="px-4 py-3">{formatDate(u.lastActivityAt)}</td>
                      <td className="px-4 py-3"><StatutBadge user={u} /></td>
                      <td className="px-4 py-3">
                        <Link
                          to={`/admin/utilisateurs/${u.id}`}
                          state={origin}
                          className="inline-flex min-h-[44px] items-center rounded-lg font-bold text-forest underline decoration-2 underline-offset-4 hover:bg-leaf-pale"
                        >
                          Ouvrir<span className="sr-only"> la fiche de {fullName(u)}</span>
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Cartes mobile */}
            <ul className="mt-6 flex flex-col gap-4 md:hidden">
              {utilisateurs.map((u) => (
                <li key={u.id} className="rounded-2xl border border-line bg-white p-5">
                  <div className="flex items-center gap-3">
                    <Avatar user={u} size="md" />
                    <div>
                      <p className="font-bold">{fullName(u)}</p>
                      <p className="break-all text-[0.9375rem] text-mist">{u.email}</p>
                    </div>
                  </div>
                  <dl className="mt-3 flex flex-col gap-1.5 text-[0.9375rem]">
                    <div className="flex justify-between gap-3">
                      <dt className="text-mist">Rôle</dt>
                      <dd><RoleBadge user={u} /></dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-mist">Statut</dt>
                      <dd><StatutBadge user={u} /></dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-mist">Connexion</dt>
                      <dd><MethodeBadge user={u} /></dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-mist">Créé le</dt>
                      <dd>{formatDate(u.createdAt)}</dd>
                    </div>
                  </dl>
                  <p className="mt-3">
                    <Link
                      to={`/admin/utilisateurs/${u.id}`}
                      state={origin}
                      className="inline-flex min-h-[44px] items-center rounded-lg font-bold text-forest underline decoration-2 underline-offset-4"
                    >
                      Ouvrir la fiche
                    </Link>
                  </p>
                </li>
              ))}
            </ul>
          </>
        )}
        {data && utilisateurs.length > 0 && pagination('Pagination des comptes, en bas', 'bas')}
      </div>

      {/* Création de compte (§3.1) : l'admin ne définit jamais le mot de passe */}
      <Modal
        open={creationOuverte}
        onClose={() => setCreationOuverte(false)}
        title="Créer un compte utilisateur"
        footer={
          <>
            <Button variant="blanc" onClick={() => setCreationOuverte(false)}>
              Annuler
            </Button>
            <Button onClick={soumettreCreation} disabled={envoi}>
              Créer le compte
            </Button>
          </>
        }
      >
        <form className="flex flex-col gap-4" onSubmit={soumettreCreation} noValidate>
          {erreurs.serveur && <Alert kind="erreur" title="Invitation impossible">{erreurs.serveur}</Alert>}
          <Alert kind="info" title="Mot de passe">
            <p>
              L'administrateur ne définit jamais le mot de passe : l'utilisateur recevra un courriel
              avec un lien temporaire sécurisé pour le définir lui-même.
            </p>
          </Alert>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Prénom" htmlFor="nu-prenom" required error={erreurs.prenom}>
              <Input id="nu-prenom" value={nouveau.prenom} onChange={(e) => { setNouveau({ ...nouveau, prenom: e.target.value }); setErreurs((er) => ({ ...er, prenom: '' })) }} invalid={!!erreurs.prenom} describedBy={erreurs.prenom ? 'nu-prenom-err' : undefined} />
            </Field>
            <Field label="Nom" htmlFor="nu-nom" required error={erreurs.nom}>
              <Input id="nu-nom" value={nouveau.nom} onChange={(e) => { setNouveau({ ...nouveau, nom: e.target.value }); setErreurs((er) => ({ ...er, nom: '' })) }} invalid={!!erreurs.nom} describedBy={erreurs.nom ? 'nu-nom-err' : undefined} />
            </Field>
          </div>
          <Field label="Adresse e-mail" htmlFor="nu-email" required error={erreurs.email}>
            <Input id="nu-email" type="email" value={nouveau.email} onChange={(e) => { setNouveau({ ...nouveau, email: e.target.value }); setErreurs((er) => ({ ...er, email: '' })) }} invalid={!!erreurs.email} describedBy={erreurs.email ? 'nu-email-err' : undefined} />
          </Field>
          <Field label="Rôle" htmlFor="nu-role" required>
            <select
              id="nu-role"
              value={nouveau.role}
              onChange={(e) => setNouveau({ ...nouveau, role: e.target.value as Role })}
              className="min-h-[48px] w-full rounded-xl border border-line bg-white px-4 text-[1.0625rem]"
            >
              <option value="utilisateur">Utilisateur</option>
              <option value="administrateur">Administrateur</option>
            </select>
          </Field>
        </form>
      </Modal>
    </>
  )
}
