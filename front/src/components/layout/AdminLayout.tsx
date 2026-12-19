import { Suspense, useEffect, useId, useRef } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { SkipLink } from '../ui/nav'
import { CommandesAffichage, useAffichage } from './Affichage'
import {
  FileText,
  Home,
  Images,
  LayoutDashboard,
  ListTree,
  LogOut,
  MessageSquare,
  Mail,
  MessagesSquare,
  Menu,
  ScrollText,
  Sparkles,
  Tags,
  Users,
  X,
} from 'lucide-react'
import { useResource } from '../../lib/community'
import { db, useDb } from '../../lib/contentStore'
import { authErrorMessage, useCurrentUser, useLogout } from '../../lib/auth'
import { asset } from '../../lib/assets'
import { siteLogoPath, siteName } from '../../lib/siteIdentity'
import { Avatar } from '../ui/misc'
import { fullName } from '../../lib/format'
import { useToast } from '../../hooks/useToast'


interface LienAdmin {
  to: string
  label: string
  icon: typeof Home
  fin?: boolean
}

const GROUPES: { titre: string; liens: LienAdmin[] }[] = [
  {
    titre: 'Pilotage',
    liens: [{ to: '/admin', label: 'Tableau de bord', icon: LayoutDashboard, fin: true }],
  },
  {
    titre: 'Contenus',
    liens: [
      { to: '/admin/articles', label: 'Articles', icon: FileText },
      { to: '/admin/categories', label: 'Catégories et tags', icon: Tags },
      { to: '/admin/medias', label: 'Médiathèque', icon: Images },
      { to: '/admin/accueil', label: 'Page d’accueil', icon: Home },
      { to: '/admin/association', label: "Page « L'association »", icon: ListTree },
      { to: '/admin/decorations', label: 'Décorations', icon: Sparkles },
    ],
  },
  {
    titre: 'Échanges',
    liens: [
      { to: '/admin/commentaires', label: 'Commentaires', icon: MessagesSquare },
      { to: '/admin/messages', label: 'Messages de contact', icon: MessageSquare },
      { to: '/admin/newsletter', label: 'Newsletter', icon: Mail },
    ],
  },
  {
    titre: 'Suivi',
    liens: [
      { to: '/admin/utilisateurs', label: 'Utilisateurs', icon: Users },
      { to: '/admin/statistiques', label: 'Statistiques', icon: LayoutDashboard },
      { to: '/admin/journal', label: "Journal d'activité", icon: ScrollText },
    ],
  },
]

function lienClasse({ isActive }: { isActive: boolean }): string {
  return `flex items-center gap-3 rounded-xl px-4 py-2.5 font-bold transition-colors ${
    isActive
      ? 'bg-white/15 text-white'
      : 'text-white/85 hover:bg-white/10 hover:text-white'
  }`
}

/** Compteurs d'éléments à traiter affichés sur les rubriques concernées
 *  (productivité : repérer d'un coup d'œil ce qui attend une action) */
function compteurLien(to: string, messagesNonLus: number): { valeur: number; urgence: boolean } | null {
  if (to === '/admin/messages') {
    return messagesNonLus > 0 ? { valeur: messagesNonLus, urgence: true } : null
  }
  if (to === '/admin/articles') {
    const n = db.trashCount ?? 0
    return n > 0 ? { valeur: n, urgence: false } : null
  }
  return null
}

function AdminNav({ onNavigate, messagesNonLus }: { onNavigate?: () => void; messagesNonLus: number }) {
  // La navigation est rendue deux fois (barre latérale et tiroir compact) : identifiants propres à chaque instance.
  const prefixe = useId()
  return (
    <nav aria-label="Navigation de l'administration" className="flex flex-col gap-5">
      {GROUPES.map((g, index) => (
        <section key={g.titre} aria-labelledby={`${prefixe}-groupe-${index}`}>
          <h2
            id={`${prefixe}-groupe-${index}`}
            className="mb-1 px-4 text-[0.8125rem] font-bold uppercase tracking-wide text-white/60"
          >
            {g.titre}
          </h2>
          <ul className="flex flex-col gap-1">
            {g.liens.map((l) => {
              const compteur = compteurLien(l.to, messagesNonLus)
              return (
                <li key={l.to}>
                  <NavLink to={l.to} end={l.fin} className={lienClasse} onClick={onNavigate}>
                    <l.icon aria-hidden="true" className="h-5 w-5 shrink-0" />
                    <span className="min-w-0 flex-1">{l.label}</span>
                    {compteur ? (
                      <span
                        className={`inline-flex min-w-[1.75rem] items-center justify-center rounded-full px-2 py-0.5 text-[0.8125rem] font-bold ${
                          compteur.urgence
                            ? 'bg-ocre text-white'
                            : 'bg-white/20 text-white'
                        }`}
                        aria-label={`${compteur.valeur} élément${compteur.valeur > 1 ? 's' : ''} à consulter`}
                      >
                        {compteur.valeur}
                      </span>
                    ) : null}
                  </NavLink>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </nav>
  )
}

/** Layout de l'administration : identité visuelle distincte du site public
 *  (colonne latérale sombre, fond instrumental) mais mêmes couleurs de marque. */
/** Les pages de messages actualisent le compteur de la navigation après chaque action. */
export type AdminMessagesContext = { refreshUnread: () => Promise<void> }

export function AdminLayout() {
  useDb()
  const logout = useLogout()
  const { pathname } = useLocation()
  const { toast } = useToast()
  const drawer = useRef<HTMLDialogElement>(null)
  const { navigationCompacte } = useAffichage()
  const sessionUser = useCurrentUser()
  // Seul le nombre de messages non lus est chargé ici : la liste elle-même est paginée par sa page.
  const nonLus = useResource<{ count: number }>(sessionUser?.role === 'administrateur' && sessionUser.statut === 'actif' ? '/admin/contact/unread' : undefined, true)
  const messagesNonLus = nonLus.data?.count ?? 0
  const refreshMessages = nonLus.refresh
  useEffect(() => {
    const refresh = () => { void refreshMessages() }
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refreshMessages])
  useEffect(() => {
    if (pathname === '/admin/messages') void refreshMessages()
  }, [pathname, refreshMessages])

  // Focus du contenu principal à chaque navigation interne
  useEffect(() => {
    drawer.current?.close()
    document.getElementById('contenu-admin')?.focus({ preventScroll: true })
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [pathname])

  const openDrawer = () => drawer.current?.showModal()
  const closeDrawer = () => drawer.current?.close()

  const onDeconnexion = async () => {
    try {
      await logout()
    } catch (error) {
      toast(authErrorMessage(error), 'erreur')
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-admin">
      <SkipLink cible="contenu-admin" />

      {/* Barre supérieure mobile */}
      <div className={`focus-inverse sticky top-0 z-40 flex min-h-[72px] items-center justify-between gap-1 bg-forest-dark px-2 py-2 text-white sm:gap-3 sm:px-4 ${navigationCompacte ? 'lg:static' : 'lg:hidden'}`}>
        <button
          type="button"
          onClick={openDrawer}
          className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-white/10 font-bold sm:px-2"
          aria-haspopup="dialog"
        >
          <Menu aria-hidden="true" className="h-6 w-6" />
          <span className="sr-only sm:not-sr-only">Menu</span>
        </button>
        <Link to="/admin" className="flex min-w-0 items-center gap-2 rounded-lg py-1 font-bold">
          <img src={asset(siteLogoPath)} alt="" width={36} height={36} className="h-9 w-9 shrink-0 rounded-lg" />
          <span className="sr-only sm:not-sr-only">Administration</span>
        </Link>
        <div className="flex shrink-0 items-center gap-1">
          <Link
            to="/"
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-white/10 font-bold sm:px-2"
          >
            <Home aria-hidden="true" className="h-5 w-5 shrink-0" />
            <span className="sr-only">Retour au site public</span>
            <span aria-hidden="true" className="hidden sm:inline">Site</span>
          </Link>
          <CommandesAffichage />
        </div>
      </div>

      <div className="flex flex-1">
        {/* Sidebar desktop */}
        <aside className={`focus-inverse sticky top-0 hidden max-h-dvh min-h-0 w-80 shrink-0 flex-col self-start bg-forest-dark p-3 lg:h-dvh ${navigationCompacte ? '' : 'lg:flex'}`}>
          <div className="scrollzone min-h-0 flex-1 overflow-y-auto p-2">
            <Link to="/admin" className="flex items-center gap-3 rounded-xl p-2 hover:bg-white/10">
              <img src={asset(siteLogoPath)} alt="" width={44} height={44} className="h-11 w-11 rounded-xl" />
              <span className="leading-tight text-white">
                <span className="block font-bold">{siteName}</span>
                <span className="block text-[0.875rem] text-white/70">Espace d'administration</span>
              </span>
            </Link>
            <div className="mt-3 px-2"><CommandesAffichage /></div>
            <div className="my-5 border-t border-white/15" aria-hidden="true" />
            <AdminNav messagesNonLus={messagesNonLus} />
          </div>
          <div className="shrink-0 border-t border-white/15 pt-2">
            {sessionUser ? (
              <div className="flex items-center gap-3 rounded-xl bg-white/10 p-3 text-white">
                <Avatar user={sessionUser} size="sm" />
                <div className="min-w-0 flex-1 leading-tight">
                  <p className="truncate font-bold">{fullName(sessionUser)}</p>
                  <p className="text-[0.8125rem] text-white/70">
                    {sessionUser.role === 'administrateur' ? 'Administrateur' : 'Utilisateur'}
                  </p>
                </div>
              </div>
            ) : null}
            <Link
              to="/"
              className="mt-2 flex min-h-12 items-center gap-3 rounded-xl px-4 py-2 font-bold text-white/85 hover:bg-white/10 hover:text-white"
            >
              <Home aria-hidden="true" className="h-5 w-5" />
              Voir le site public
            </Link>
            <button
              type="button"
              onClick={onDeconnexion}
              className="flex min-h-12 w-full items-center gap-3 rounded-xl px-4 py-2 font-bold text-white/85 hover:bg-white/10 hover:text-white"
            >
              <LogOut aria-hidden="true" className="h-5 w-5" />
              Déconnexion
            </button>
          </div>
        </aside>

        {/* Tiroir mobile */}
        <dialog
          ref={drawer}
          aria-label="Menu de l'administration"
          className="fixed inset-y-0 left-0 m-0 h-dvh max-h-full w-[min(24rem,calc(100vw-3rem))] max-w-none rounded-r-2xl border-r border-admin-line bg-forest-dark p-0"
        >
          <div className="flex h-full flex-col">
            <div className="flex items-center justify-between border-b border-white/15 p-4">
              <p className="font-bold text-white">Administration</p>
              <button
                type="button"
                onClick={closeDrawer}
                className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-white/10 px-4 font-bold text-white"
              >
                <X aria-hidden="true" className="h-6 w-6" />
                Fermer
              </button>
            </div>
            <div className="scrollzone min-h-0 flex-1 overflow-y-auto p-4">
              <AdminNav onNavigate={closeDrawer} messagesNonLus={messagesNonLus} />
            </div>
            <div className="focus-inverse shrink-0 border-t border-white/15 p-2 sm:p-4">
              {sessionUser && <p className="truncate px-4 pt-2 font-bold text-white">{fullName(sessionUser)}</p>}
              <Link
                to="/"
                onClick={closeDrawer}
                className="flex items-center gap-3 rounded-xl px-4 py-3 font-bold text-white/85 hover:bg-white/10 hover:text-white"
              >
                <Home aria-hidden="true" className="h-5 w-5" />
                Voir le site public
              </Link>
              <button
                type="button"
                onClick={() => {
                  closeDrawer()
                  onDeconnexion()
                }}
                className="flex w-full items-center gap-3 rounded-xl px-4 py-3 font-bold text-white/85 hover:bg-white/10 hover:text-white"
              >
                <LogOut aria-hidden="true" className="h-5 w-5" />
                Déconnexion
              </button>
            </div>
          </div>
        </dialog>

        {/* Contenu */}
        <main id="contenu-admin" tabIndex={-1} className={`min-w-0 flex-1 scroll-mt-20 outline-none ${navigationCompacte ? '' : 'lg:scroll-mt-0'}`}>
          <Suspense fallback={<p className="p-6" role="status">Chargement de la page…</p>}>
            <Outlet context={{ refreshUnread: refreshMessages } satisfies AdminMessagesContext} />
          </Suspense>
        </main>
      </div>

    </div>
  )
}

/** En-tête de page administration (h1 + actions) */
export function AdminPageHead({
  titre,
  description,
  children,
}: {
  titre: string
  description?: string
  children?: React.ReactNode
}) {
  return (
    <div className="border-b border-admin-line bg-white px-4 py-6 md:px-8">
      <div className="mx-auto flex max-w-6xl flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl text-forest md:text-3xl">{titre}</h1>
          {description ? <p className="mt-1 max-w-2xl text-mist">{description}</p> : null}
        </div>
        {children ? <div className="flex flex-wrap gap-3">{children}</div> : null}
      </div>
    </div>
  )
}

