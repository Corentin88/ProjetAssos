import { matchPath, Outlet, useLocation } from 'react-router-dom'
import { Suspense, useEffect, useLayoutEffect, useRef } from 'react'
import { SiteHeader } from './SiteHeader'
import { SiteFooter } from './SiteFooter'
import { SkipLink } from '../ui/nav'
import { articleResultsHash } from '../content/ArticleCategories'
import { ContentLoading } from '../content/ContentGate'
import { DecorationPage, DecorationPreviewBar, DecorationProvider } from '../../decorations/Decorations'

/** Layout public : lien d'évitement, en-tête, contenu principal, pied de page */
export function PublicLayout() {
  const { pathname, hash, search } = useLocation()
  const contenu = useRef<HTMLElement>(null)
  const publicLayout = useRef<HTMLDivElement>(null)
  const header = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const element = header.current
    const root = publicLayout.current
    if (!element || !root) return
    const measure = () => root.style.setProperty('--site-header-height', `${element.getBoundingClientRect().height}px`)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const focusPath = useRef<string>()

  useLayoutEffect(() => {
    // L'accueil et la liste des actualités restaurent leur propre position au retour.
    if (!matchPath('/', pathname) && !matchPath('/actualites', pathname)) {
      window.scrollTo({ top: 0, behavior: 'instant' })
    }
  }, [pathname])

  // Au changement de page, replacer le focus et la lecture en haut du contenu
  useEffect(() => {
    if (focusPath.current === pathname) return
    focusPath.current = pathname
    const params = new URLSearchParams(search)
    const categoryEntry = pathname === '/actualites' && Boolean(params.get('cat') ?? params.get('categorie')) && !params.has('avancee')
    if (hash !== articleResultsHash && !categoryEntry) contenu.current?.focus({ preventScroll: true })
  }, [pathname, hash, search])

  return (
    // isolate : l'arrière-plan décoratif (z-index négatif) reste derrière le contenu mais devant le fond de page.
    <DecorationProvider>
      <div ref={publicLayout} className="isolate flex min-h-screen flex-col bg-sand">
        <SkipLink cible="contenu-principal" />
        <DecorationPreviewBar />
        <SiteHeader headerRef={header} />
        <main id="contenu-principal" ref={contenu} tabIndex={-1} className="flex-1 scroll-mt-20 outline-none">
          {/* Pages chargées à la demande : l'état de chargement réserve la hauteur de l'écran, le pied de page ne bouge pas. */}
          <Suspense fallback={<ContentLoading label="Chargement de la page…" />}>
            <Outlet />
          </Suspense>
        </main>
        <SiteFooter />
        <DecorationPage />
      </div>
    </DecorationProvider>
  )
}

/** Titre de page standardisé (h1 unique par page) */
export function PageHead({
  titre,
  sousTitre,
  children,
}: {
  titre: string
  sousTitre?: string
  children?: React.ReactNode
}) {
  return (
    <div className="border-b border-line bg-white">
      <div className="mx-auto max-w-7xl px-4 py-10 md:py-12">
        <h1 className="text-forest">{titre}</h1>
        {/* Les introductions administrables conservent leurs sauts de ligne. */}
        {sousTitre ? <p className="mt-3 max-w-3xl whitespace-pre-line text-lg text-mist">{sousTitre}</p> : null}
        {children}
      </div>
    </div>
  )
}
