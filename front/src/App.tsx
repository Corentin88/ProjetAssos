import { lazy, Suspense, useEffect, useRef } from 'react'
import { loadNotifications } from './lib/community'
import { matchPath, Route, Routes, useLocation, useSearchParams } from 'react-router-dom'
import { ErreurBoundary } from './components/ErreurBoundary'
import { ToastProvider } from './hooks/useToast'
import { PublicLayout } from './components/layout/PublicLayout'
import { RequireAdmin, RequireAuth } from './components/layout/guards'
import { observeBrowserSession, restoreSession, revalidateSession, trackSessionActivity, useCurrentUser } from './lib/auth'
import { clearAdminContent, ensureContent } from './lib/content'
import { SessionWarnings } from './components/auth/SessionWarnings'
import { memoriserRetourGoogle } from './lib/auth-return'
import { ContentGate, ContentLoading } from './components/content/ContentGate'
import { articleContentPath, articlesListPath, homeBannerPath, homeContentPath, loadPublic, siteContentPath } from './lib/publicContent'
import { PwaUpdate } from './components/layout/PwaUpdate'
import { precacheAdministration } from './lib/pwa-update'

// Pages publiques chargées avec l'application : l'accueil et les actualités, entrées principales du site,
// s'affichent sans requête supplémentaire. Les autres pages sont chargées à la demande (Suspense de PublicLayout).
import { Accueil } from './pages/public/Accueil'
import { Actualites } from './pages/public/Actualites'
import { RedirectionRecherche } from './pages/public/Recherche'
import { PageConflit, PageIntrouvable } from './pages/public/ErrorPages'

const loadContact = () => import('./pages/public/Contact')
const Contact = lazy(() => loadContact().then(module => ({ default: module.Contact })))
const AssociationPage = lazy(() => loadContact().then(module => ({ default: module.AssociationPage })))
const loadAuthPages = () => import('./pages/public/AuthPages')
const Connexion = lazy(() => loadAuthPages().then(module => ({ default: module.Connexion })))
const Inscription = lazy(() => loadAuthPages().then(module => ({ default: module.Inscription })))
const MotDePasseOublie = lazy(() => loadAuthPages().then(module => ({ default: module.MotDePasseOublie })))
const ConfirmerMotDePasse = lazy(() => loadAuthPages().then(module => ({ default: module.ConfirmerMotDePasse })))
const loadProfilPublic = () => import('./pages/public/ProfilPublic')
const ProfilPublic = lazy(() => loadProfilPublic().then(module => ({ default: module.ProfilPublic })))
const ProfilPublicCommentaires = lazy(() => loadProfilPublic().then(module => ({ default: module.ProfilPublicCommentaires })))
const loadLegalPages = () => import('./pages/public/LegalPages')
const MentionsLegales = lazy(() => loadLegalPages().then(module => ({ default: module.MentionsLegales })))
const Confidentialite = lazy(() => loadLegalPages().then(module => ({ default: module.Confidentialite })))
const Accessibilite = lazy(() => loadLegalPages().then(module => ({ default: module.Accessibilite })))

// Espace personnel (§13) : un seul module pour la mise en page et ses pages, sans attente en cascade.
const loadCompte = () => import('./pages/compte/routes')
const MonCompte = lazy(() => loadCompte().then(module => ({ default: module.MonCompte })))
const Profil = lazy(() => loadCompte().then(module => ({ default: module.Profil })))
const Securite = lazy(() => loadCompte().then(module => ({ default: module.Securite })))
const MesCommentaires = lazy(() => loadCompte().then(module => ({ default: module.MesCommentaires })))
const NotificationsPage = lazy(() => loadCompte().then(module => ({ default: module.NotificationsPage })))
const SuppressionCompte = lazy(() => loadCompte().then(module => ({ default: module.SuppressionCompte })))
const NewsletterCompte = lazy(() => loadCompte().then(module => ({ default: module.NewsletterCompte })))
const NewsletterConfirmation = lazy(() => import('./pages/public/NewsletterConfirmation').then(module => ({ default: module.NewsletterConfirmation })))

const ArticleDetail = lazy(() => import('./pages/public/ArticleDetail').then(module => ({ default: module.ArticleDetail })))

// Administration. La mise en page est demandée dès l'ouverture d'une route d'administration, pendant la
// vérification de la session : elle est prête quand la page demandée commence à se charger.
const loadAdminLayout = () => import('./components/layout/AdminLayout')
const AdminLayout = lazy(() => loadAdminLayout().then(module => ({ default: module.AdminLayout })))
const Dashboard = lazy(() => import('./pages/admin/Dashboard').then(module => ({ default: module.Dashboard })))
const ArticlesAdmin = lazy(() => import('./pages/admin/ArticlesAdmin').then(module => ({ default: module.ArticlesAdmin })))
const ArticleEditor = lazy(() => import('./pages/admin/ArticleEditor').then(module => ({ default: module.ArticleEditor })))
const ArticlePreview = lazy(() => import('./pages/admin/ArticleEditor').then(module => ({ default: module.ArticlePreview })))
const CategoriesTagsAdmin = lazy(() => import('./pages/admin/CategoriesTagsAdmin').then(module => ({ default: module.CategoriesTagsAdmin })))
const CommentairesAdmin = lazy(() => import('./pages/admin/CommentairesAdmin').then(module => ({ default: module.CommentairesAdmin })))
const MediasAdmin = lazy(() => import('./pages/admin/MediasAdmin').then(module => ({ default: module.MediasAdmin })))
const UtilisateursAdmin = lazy(() => import('./pages/admin/UtilisateursAdmin').then(module => ({ default: module.UtilisateursAdmin })))
const UtilisateurDetail = lazy(() => import('./pages/admin/UtilisateurDetail').then(module => ({ default: module.UtilisateurDetail })))
const MessagesAdmin = lazy(() => import('./pages/admin/MessagesAdmin').then(module => ({ default: module.MessagesAdmin })))
const AssociationAdmin = lazy(() => import('./pages/admin/AssociationAdmin').then(module => ({ default: module.AssociationAdmin })))
const AccueilAdmin = lazy(() => import('./pages/admin/AccueilAdmin').then(module => ({ default: module.AccueilAdmin })))
const StatistiquesAdmin = lazy(() => import('./pages/admin/StatistiquesAdmin').then(module => ({ default: module.StatistiquesAdmin })))
const DecorationsAdmin = lazy(() => import('./pages/admin/DecorationsAdmin').then(module => ({ default: module.DecorationsAdmin })))
const NewsletterAdmin = lazy(() => import('./pages/admin/NewsletterAdmin').then(module => ({ default: module.NewsletterAdmin })))
const JournalAdmin = lazy(() => import('./pages/admin/JournalAdmin').then(module => ({ default: module.JournalAdmin })))

/** Actualités : la première page de résultats est attendue avec les données communes. */
function ActualitesRoute() {
  const [params] = useSearchParams()
  return <ContentGate resources={[articlesListPath(params)]}><Actualites /></ContentGate>
}

export default function App() {
  const { key, pathname, search } = useLocation()
  const user = useCurrentUser()
  const adminOwner = useRef<string>()
  useEffect(() => {
    const stopObserving = observeBrowserSession()
    void restoreSession()
    const refreshProfile = () => { void revalidateSession() }
    window.addEventListener('focus', refreshProfile)
    const interactions = ['pointerdown', 'keydown', 'input', 'wheel', 'touchmove'] as const
    // Les événements d’édition peuvent être interceptés avant de remonter à la fenêtre.
    for (const event of interactions) window.addEventListener(event, trackSessionActivity, { capture: true, passive: true })
    return () => {
      stopObserving?.()
      window.removeEventListener('focus', refreshProfile)
      for (const event of interactions) window.removeEventListener(event, trackSessionActivity, true)
    }
  }, [])
  useEffect(() => { void revalidateSession() }, [key])
  useEffect(() => {
    if (pathname !== '/connexion') memoriserRetourGoogle(null)
  }, [pathname])
  const notificationOwner = user?.statut === 'actif' ? user.id : undefined
  useEffect(() => {
    const refresh = () => { void loadNotifications(notificationOwner) }
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [key, pathname, notificationOwner])
  const searchRef = useRef(search)
  searchRef.current = search
  useEffect(() => {
    // Ressources de la page demandées en parallèle dès la navigation, sans attendre le rendu de la
    // page ni le chargement différé de son code : pas de cascade réseau.
    const article = matchPath('/actualites/:slug', pathname)
    const page = matchPath('/', pathname) ? homeContentPath
      : matchPath('/actualites', pathname) ? articlesListPath(new URLSearchParams(searchRef.current))
        : article?.params.slug ? articleContentPath(article.params.slug) : undefined
    if (!page) return
    void loadPublic(siteContentPath)
    void loadPublic(page)
    if (page === homeContentPath) void loadPublic(homeBannerPath)
  }, [pathname])
  useEffect(() => {
    const owner = user?.role === 'administrateur' && user.statut === 'actif' ? user.id : undefined
    if (adminOwner.current !== owner) {
      clearAdminContent()
      adminOwner.current = owner
    }
    if (matchPath('/admin/*', pathname)) void loadAdminLayout().catch(() => undefined)
    if (owner && matchPath('/admin/*', pathname)) void ensureContent('admin')
    // Un administrateur garde l'accès aux modules d'administration de ce build après une mise à jour du site.
    if (owner) precacheAdministration()
  }, [pathname, user?.id, user?.role, user?.statut])

  return (
    <ErreurBoundary>
      <ToastProvider>
        <SessionWarnings />
        <PwaUpdate />
        <Routes>
          {/* Site public */}
          <Route element={<PublicLayout />}>
            <Route path="/" element={<ContentGate resources={[homeContentPath]} optional={[homeBannerPath]}><Accueil /></ContentGate>} />
            <Route path="/association" element={<ContentGate><AssociationPage /></ContentGate>} />
            <Route path="/actualites" element={<ActualitesRoute />} />
            <Route path="/actualites/:slug" element={<ContentGate>
              <Suspense fallback={<ContentLoading label="Chargement de l’article…" />}>
                <ArticleDetail />
              </Suspense>
            </ContentGate>} />
            {/* La recherche est intégrée à la page des actualités (brief V3 §2) :
                l'ancienne route redirige vers /actualites avec ses paramètres */}
            <Route path="/recherche" element={<RedirectionRecherche />} />
            <Route path="/contact" element={<ContentGate><Contact /></ContentGate>} />

            {/* Authentification (§3 à §9) */}
            <Route path="/connexion" element={<Connexion />} />
            <Route path="/inscription" element={<Inscription />} />
            <Route path="/mot-de-passe-oublie" element={<MotDePasseOublie />} />
            <Route path="/reinitialiser-mot-de-passe" element={<ConfirmerMotDePasse />} />
            <Route path="/newsletter/confirmer" element={<NewsletterConfirmation />} />
            <Route path="/definir-mot-de-passe" element={<ConfirmerMotDePasse premierMotDePasse />} />

            {/* Profils publics (§14, §15) — réservés aux utilisateurs connectés */}
            <Route
              path="/profil/:id"
              element={
                <RequireAuth>
                  <ProfilPublic />
                </RequireAuth>
              }
            />
            <Route
              path="/profil/:id/commentaires"
              element={
                <RequireAuth>
                  <ProfilPublicCommentaires />
                </RequireAuth>
              }
            />

            {/* Pages légales et accessibilité */}
            <Route path="/mentions-legales" element={<MentionsLegales />} />
            <Route path="/confidentialite" element={<Confidentialite />} />
            <Route path="/accessibilite" element={<Accessibilite />} />

            {/* Espace personnel « Mon compte » (§13) */}
            <Route path="/mon-compte" element={<MonCompte />}>
              <Route index element={<Profil />} />
              <Route path="securite" element={<Securite />} />
              <Route path="mes-commentaires" element={<MesCommentaires />} />
              <Route path="notifications" element={<NotificationsPage />} />
              <Route path="newsletter" element={<NewsletterCompte />} />
              <Route path="supprimer" element={<SuppressionCompte />} />
            </Route>

            <Route path="/erreur/409" element={<PageConflit />} />
            <Route path="*" element={<PageIntrouvable />} />
          </Route>

          {/* Administration (§2.3, §37 à §41) */}
          <Route
            path="/admin"
            element={
              <RequireAdmin>
                <Suspense fallback={<ContentLoading label="Chargement de l’administration…" />}>
                  <AdminLayout />
                </Suspense>
              </RequireAdmin>
            }
          >
            <Route index element={<Dashboard />} />
            <Route path="articles" element={<ContentGate admin><ArticlesAdmin /></ContentGate>} />
            <Route path="articles/nouveau" element={<ContentGate admin><ArticleEditor /></ContentGate>} />
            <Route path="articles/:id" element={<ContentGate admin><ArticleEditor /></ContentGate>} />
            <Route path="articles/:id/preview" element={<ContentGate admin><ArticlePreview /></ContentGate>} />
            <Route path="categories" element={<ContentGate admin><CategoriesTagsAdmin /></ContentGate>} />
            <Route path="commentaires" element={<CommentairesAdmin />} />
            <Route path="medias" element={<ContentGate admin><MediasAdmin /></ContentGate>} />
            <Route path="utilisateurs" element={<UtilisateursAdmin />} />
            <Route path="utilisateurs/:id" element={<UtilisateurDetail />} />
            <Route path="messages" element={<MessagesAdmin />} />
            <Route path="newsletter" element={<NewsletterAdmin />} />
            <Route path="association" element={<AssociationAdmin />} />
            <Route path="accueil" element={<AccueilAdmin />} />
            <Route path="decorations" element={<DecorationsAdmin />} />
            <Route path="statistiques" element={<StatistiquesAdmin />} />
            <Route path="journal" element={<JournalAdmin />} />
          </Route>
        </Routes>
      </ToastProvider>
    </ErreurBoundary>
  )
}
