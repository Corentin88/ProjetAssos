import { useCurrentUser } from '../../lib/auth'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowRight, Newspaper, Search, SlidersHorizontal } from 'lucide-react'
import { borneRecherche, homeBannerPath, homeContentPath, longueurMaxRecherche, usePublicResource } from '../../lib/publicContent'
import type { HomeContent } from '../../lib/publicContent'
import { ArticleCarousel } from '../../components/content/ArticleCarousel'
import { ArticleCard } from '../../components/content/ArticleCard'
import { ArticleCategories } from '../../components/content/ArticleCategories'
import { Button, Input, buttonClasses } from '../../components/ui/form'
import { EmptyState } from '../../components/ui/feedback'
import { imageSizes, mediaUrl, responsiveImage } from '../../lib/assets'
import { useScrollMemory } from '../../hooks/common'
import { defaultBanner, defaultFeaturedSeconds } from '../../lib/homeBanner'
import type { HomeBannerResponse } from '../../lib/homeBanner'
import { HomeBannerPhotos } from '../../components/content/HomeBannerPhotos'
import { NewsletterSignup } from '../../components/content/NewsletterSignup'
import { useNewsletterAvailable } from '../../lib/newsletter'
import { usePublicPageView } from '../../lib/traffic'
import { usePageTexts } from '../../lib/pageTexts'
import { DecorationAction, DecorationBanner, DecorationFrame, DecorationMessage } from '../../decorations/Decorations'

/** Accueil (§26) : présentation, recherche, catégories, carrousel et dernières actualités. */
export function Accueil() {
  usePublicPageView('HOME')
  useScrollMemory('accueil')
  const newsletterOuverte = useNewsletterAvailable()
  const navigate = useNavigate()
  const utilisateur = useCurrentUser()
  const textes = usePageTexts('HOME')

  // Six derniers articles et carrousel (sélection complétée par les récents) calculés par l’API ;
  // ContentGate attend cette ressource avant le premier affichage.
  const { data: accueil } = usePublicResource<HomeContent>(homeContentPath)
  const derniers = accueil?.recents ?? []
  const aLaUne = accueil?.carrousel ?? []
  const [recherche, setRecherche] = useState('')
  const criteres = new URLSearchParams()
  if (recherche.trim()) criteres.set('q', recherche.trim())
  const rechercheAvancee = new URLSearchParams(criteres)
  rechercheAvancee.set('avancee', '1')
  // Bannière chargée avec l'accueil et attendue par ContentGate : sa photographie ne décale pas la page.
  const { data } = usePublicResource<HomeBannerResponse>(homeBannerPath)
  const banner = data?.banner ?? defaultBanner
  const sources = data?.banner?.images.map(image => mediaUrl(image.file)) ?? []
  const responsiveSources = new Map(data?.banner?.images.map(image => [mediaUrl(image.file), responsiveImage(image, imageSizes.banniere)]))
  const animatedSources = new Set(data?.banner?.images.filter(image => image.animated).map(image => mediaUrl(image.file)))
  const photoSeconds = banner.photoSeconds ?? defaultBanner.photoSeconds
  const internalLink = banner.buttonHref.startsWith('/')
  const buttonContent = <><DecorationAction /><Newspaper aria-hidden="true" className="h-5 w-5 shrink-0" />{banner.buttonLabel}</>

  const lancerRecherche = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    navigate({ pathname: '/actualites', search: criteres.toString() })
  }

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-5 sm:space-y-10 sm:py-8">
      <div>
        {/* Bannière de bienvenue équilibrée (sans monopoliser l'écran) */}
        <section
          aria-labelledby="titre-accueil"
          className="relative overflow-hidden rounded-2xl bg-forest-dark text-white md:flex"
        >
          {/* Sans photographie, le décor encadre la bannière entière. */}
          {sources.length === 0 && <DecorationBanner />}
          {/* Le texte reste au-dessus des ornements de la bannière. */}
          <div className="focus-inverse relative z-[2] min-w-0 flex-[1.1] self-center px-5 py-6 [overflow-wrap:anywhere] sm:p-8 lg:px-10">
            <DecorationMessage />
            <h1 id="titre-accueil" className="text-[1.75rem] leading-tight sm:text-4xl lg:text-[2.625rem]">
              {banner.title}
            </h1>
            <p className="mt-3 max-w-lg whitespace-pre-line text-base text-white/90 sm:text-lg">
              {banner.description}
            </p>
            {(banner.buttonHref || !utilisateur) && (
              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 sm:mt-5">
                {banner.buttonHref && (internalLink ? (
                  <Link to={banner.buttonHref} className={buttonClasses('blanc', 'petit')}>{buttonContent}</Link>
                ) : (
                  <a href={banner.buttonHref} rel="noopener noreferrer" className={buttonClasses('blanc', 'petit')}>{buttonContent}</a>
                ))}
                {!utilisateur ? (
                  <Link
                    to="/inscription"
                    className="inline-flex min-h-11 items-center rounded-lg text-base font-bold text-white underline underline-offset-4 hover:text-leaf-pale"
                  >
                    Créer un compte
                  </Link>
                ) : null}
              </div>
            )}
          </div>
          {sources.length > 0 && (
            <HomeBannerPhotos key={JSON.stringify([photoSeconds, sources])} sources={sources} seconds={photoSeconds} animatedSources={animatedSources}
              responsiveSources={responsiveSources}>
              {/* Le décor épouse le cadre de la photographie, sans toucher à son recadrage. */}
              <DecorationBanner />
            </HomeBannerPhotos>
          )}
        </section>
      </div>

      <div className="space-y-4">
        {/* Accès à la recherche (§26) */}
        <form
          role="search"
          aria-label="Recherche rapide d’articles"
          onSubmit={lancerRecherche}
          className="carte grid gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-3"
        >
          <div className="flex min-w-0 items-center gap-2">
            <label htmlFor="accueil-recherche" className="sr-only">Rechercher un article</label>
            <Input
              id="accueil-recherche"
              name="q"
              type="search"
              value={recherche}
              maxLength={longueurMaxRecherche}
              onChange={e => setRecherche(borneRecherche(e.target.value))}
              placeholder="Rechercher un article"
              className="min-w-0"
            />
            <Button type="submit" className="shrink-0">
              <Search aria-hidden="true" className="h-5 w-5" />
              <span className="sr-only md:not-sr-only">Rechercher</span>
            </Button>
          </div>
          <Link
            to={{ pathname: '/actualites', search: rechercheAvancee.toString() }}
            className="inline-flex min-h-11 items-center gap-2 justify-self-start rounded-lg px-2 text-base font-bold text-forest underline underline-offset-4 hover:bg-leaf-pale"
          >
            <SlidersHorizontal aria-hidden="true" className="h-4 w-4" />
            Recherche avancée
          </Link>
        </form>
        <ArticleCategories filters={criteres} home />
      </div>

      {/* Zone d'articles mis en avant (§26) — carrousel contrôlable et pausable */}
      {aLaUne.length > 0 ? (
        <section aria-labelledby="titre-une">
          <h2 id="titre-une" className="mb-3 text-2xl text-forest sm:mb-4">{textes.featuredTitle}</h2>
          <ArticleCarousel articles={aLaUne} seconds={accueil?.featuredSeconds ?? defaultFeaturedSeconds} />
        </section>
      ) : null}

      {/* Les six dernières actualités (§26) */}
      <section aria-labelledby="titre-derniers">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 sm:mb-4">
          <h2 id="titre-derniers" className="text-2xl text-forest">{textes.recentTitle}</h2>
          <Link
            to="/actualites"
            className="inline-flex min-h-11 items-center gap-2 rounded-lg text-base font-bold text-forest underline underline-offset-4 hover:bg-leaf-pale"
          >
            Voir toutes les actualités
            <ArrowRight aria-hidden="true" className="h-5 w-5" />
          </Link>
        </div>
        {derniers.length ? (
          <ul className="grid gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">
            {derniers.map((a, index) => (
              <li key={a.id} className="min-w-0">
                <ArticleCard article={a} decorationIndex={index} />
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState icon={Newspaper} title="Aucun article publié pour le moment" />
        )}
      </section>

      {/* Présentation courte de l'association */}
      <section
        aria-labelledby="titre-presentation"
        className="relative rounded-2xl border border-line bg-leaf-pale px-5 py-6 sm:px-7"
      >
        <DecorationFrame variant="section" />
        <div className="relative">
          <h2 id="titre-presentation" className="text-2xl text-forest">{textes.associationTitle}</h2>
          {textes.associationText && <p className="mt-2 max-w-xl text-base text-bark sm:text-lg">{textes.associationText}</p>}
          <Link to="/association" className={`mt-4 ${buttonClasses('secondaire', 'petit')}`}>
            <DecorationAction />
            Découvrir l’association
            <ArrowRight aria-hidden="true" className="h-5 w-5" />
          </Link>
        </div>
      </section>

      {/* Abonnement à la newsletter sans compte (même composant que le pied de page) */}
      {newsletterOuverte ? <NewsletterSignup title="Recevoir les nouvelles publications" /> : null}
    </div>
  )
}
