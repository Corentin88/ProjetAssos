import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronDown, RotateCcw, Search, SearchX, SlidersHorizontal, X } from 'lucide-react'
import { publicContent, useDbVersion } from '../../lib/contentStore'
import { publishedYears, searchArticles } from '../../lib/selectors'
import { formatArticleDate, validCivilDay } from '../../lib/article-date'
import { articleSortOptions, articleSortPatch, articleSortSelection, normaliserParametresArticles } from '../../lib/articleSearchParams'
import { categoryGroupLabels, categoryGroups, expandedCategoryGroup, groupCategories } from '../../lib/categoryOrganization'
import { Button, Field, Input, Select } from '../ui/form'
import { EmptyState } from '../ui/feedback'
import { Pagination } from '../ui/nav'
import { ArticleCard } from './ArticleCard'
import { ArticleCategories, articleResultsHash } from './ArticleCategories'

const PAR_PAGE = 12

/** Recherche progressive intégrée à la page des actualités (§24, §25) :
 *  une barre de recherche toujours visible, un panneau de filtres dépliable
 *  (les critères sont conservés quand on le referme), des résultats sur la
 *  même page. L'état est porté par l'URL (q, annee, cat, tag, tri, ordre,
 *  page) : retour depuis un article restaure la recherche, les filtres, le
 *  tri, la page de pagination et la position de défilement. */
export function ArticlesExplorer({ titreResultats }: { titreResultats?: string }) {
  const version = useDbVersion()
  const [params, setParams] = useSearchParams()
  const { hash, key } = useLocation()
  const navigate = useNavigate()

  const q = params.get('q') ?? ''
  const annee = params.get('annee') ?? ''
  const du = validCivilDay(params.get('du'))
  const au = validCivilDay(params.get('au'))
  const cat = params.get('cat') ?? params.get('categorie') ?? ''
  const tag = params.get('tag') ?? ''
  const { tri, ordre, value: sortValue } = articleSortSelection(params)
  const pageParam = Number(params.get('page'))
  const page = Number.isSafeInteger(pageParam) && pageParam > 0 ? pageParam : 1
  const nbFiltres = [annee, du, au, cat, tag].filter(Boolean).length
  const rechercheActive = Boolean(q.trim()) || nbFiltres > 0
  const reinitialisationDisponible = rechercheActive || ['q', 'tri', 'ordre', 'page', 'du', 'au'].some(critere => params.has(critere))
  const titreListe = useRef<HTMLHeadingElement>(null)
  const pageDemandee = useRef<number>()

  const versResultats = hash === articleResultsHash
  const [panneauOuvert, setPanneauOuvert] = useState(
    () => !versResultats && (params.has('avancee') || Boolean(du || au) || (!cat && nbFiltres > 0)),
  )

  // Une nouvelle navigation par catégorie replie le panneau, même sur une liste déjà montée.
  useLayoutEffect(() => {
    if (versResultats) setPanneauOuvert(false)
  }, [key, versResultats])

  const maj = (patch: Record<string, string | undefined>, replace = false) => {
    const next = normaliserParametresArticles(params)
    Object.entries(patch).forEach(([k, v]) => {
      if (v === undefined || v === '') next.delete(k)
      else next.set(k, v)
    })
    if (!('page' in patch)) next.delete('page')
    if (next.toString() !== params.toString()) setParams(next, { replace })
  }

  const resultats = useMemo(
    () =>
      searchArticles({
        q,
        annee: annee || undefined,
        du,
        au,
        categorieId: cat || undefined,
        tagId: tag || undefined,
        tri,
        ordre,
      }),
    [version, q, annee, du, au, cat, tag, tri, ordre],
  )

  const totalPages = Math.max(1, Math.ceil(resultats.length / PAR_PAGE))
  const pageCourante = Math.min(page, totalPages)
  const visibles = resultats.slice((pageCourante - 1) * PAR_PAGE, pageCourante * PAR_PAGE)

  // Les anciens liens restent valides. Une page hors plage est ramenée à celle affichée.
  useEffect(() => {
    const pageInvalide = params.has('page') && params.get('page') !== String(pageCourante)
    if (!params.has('avancee') && !params.has('categorie') && !pageInvalide) return
    if (params.has('avancee') && !versResultats) setPanneauOuvert(true)
    const next = normaliserParametresArticles(params)
    next.delete('avancee')
    if (pageInvalide) {
      if (pageCourante > 1) next.set('page', String(pageCourante))
      else next.delete('page')
    }
    navigate({ search: next.toString(), hash }, { replace: true })
  }, [params, navigate, hash, versResultats, pageCourante])

  useEffect(() => {
    if (pageDemandee.current !== pageCourante) return
    pageDemandee.current = undefined
    titreListe.current?.focus({ preventScroll: true })
    titreListe.current?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }, [pageCourante])

  const annees = useMemo(() => publishedYears(), [version])
  const groups = groupCategories(publicContent.categories)
  const selectedCategory = publicContent.categories.find(category => category.id === cat)
  const selectedTag = publicContent.tags.find(item => item.id === tag)
  const changeCategory = (categoryId: string) => {
    const open = expandedCategoryGroup(params.get('groupe'), selectedCategory?.navigationGroup)
    maj({ cat: categoryId, groupe: categoryId ? undefined : open?.toLowerCase() })
  }

  const reinitialiser = () => {
    // Les critères sont effacés mais le panneau garde son état : on ne perd
    // pas le contexte de recherche en cours
    setParams(new URLSearchParams(), { replace: false })
  }

  /** Puces des critères actifs, retirables individuellement */
  const puces: { label: string; onRetirer: () => void }[] = []
  if (q.trim()) {
    puces.push({ label: `« ${q.trim()} »`, onRetirer: () => maj({ q: undefined }) })
  }
  if (annee) puces.push({ label: `Année : ${annee}`, onRetirer: () => maj({ annee: undefined }) })
  if (du) puces.push({ label: `Depuis le ${formatArticleDate(du + 'T12:00:00Z')}`, onRetirer: () => maj({ du: undefined }) })
  if (au) puces.push({ label: `Jusqu’au ${formatArticleDate(au + 'T12:00:00Z')}`, onRetirer: () => maj({ au: undefined }) })
  if (cat) {
    const nom = selectedCategory?.nom ?? 'introuvable'
    puces.push({ label: `Catégorie : ${nom}`, onRetirer: () => changeCategory('') })
  }
  if (tag) {
    puces.push({ label: `Tag : ${selectedTag ? `#${selectedTag.nom}` : 'introuvable'}`, onRetirer: () => maj({ tag: undefined }) })
  }
  return (
    <div>
      {/* Recherche progressive : barre simple + panneau de filtres dépliable */}
      <form
        id={articleResultsHash.slice(1)}
        tabIndex={-1}
        role="search"
        aria-label="Rechercher et filtrer les articles"
        onSubmit={(e) => e.preventDefault()}
        className="carte scroll-mt-20 p-3 sm:p-6"
      >
        <div className="grid gap-2 min-[480px]:grid-cols-[minmax(0,1fr)_auto] sm:gap-3">
          <div className="relative min-w-0">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-mist"
            />
            <Input
              id="recherche-q"
              type="search"
              value={q}
              placeholder="Rechercher un article"
              aria-label="Rechercher dans les articles (titre, contenu, auteur, catégories et tags)"
              className="min-h-[52px] pl-12"
              onChange={(e) => maj({ q: e.target.value }, true)}
            />
          </div>
          <button
            type="button"
            onClick={() => setPanneauOuvert((o) => !o)}
            aria-expanded={panneauOuvert}
            aria-controls="panneau-filtres"
            className={`inline-flex min-h-[52px] shrink-0 items-center justify-center gap-1 justify-self-start rounded-xl px-2.5 font-bold transition-colors motion-reduce:transition-none sm:gap-2 sm:px-5 ${
              panneauOuvert
                ? 'bg-forest text-white hover:bg-forest-dark'
                : 'border border-line bg-white text-forest hover:bg-leaf-pale'
            }`}
          >
            <SlidersHorizontal aria-hidden="true" className="h-5 w-5" />
            Filtres
            {nbFiltres > 0 ? (
              <span
                className={`inline-flex min-w-[1.5rem] items-center justify-center rounded-full px-1.5 py-0.5 text-[0.8125rem] ${
                  panneauOuvert ? 'bg-white/25' : 'bg-forest text-white'
                }`}
                aria-label={`${nbFiltres} filtre${nbFiltres > 1 ? 's' : ''} actif${nbFiltres > 1 ? 's' : ''}`}
              >
                {nbFiltres}
              </span>
            ) : null}
            <ChevronDown
              aria-hidden="true"
              className={`hidden h-5 w-5 transition-transform motion-reduce:transition-none sm:block ${panneauOuvert ? 'rotate-180' : ''}`}
            />
          </button>
        </div>

        {/* Panneau de filtres : le refermer conserve les critères portés par l'URL. */}
        <div
          id="panneau-filtres"
          hidden={!panneauOuvert}
          className={`mt-4 gap-x-5 gap-y-4 rounded-xl border border-line bg-sand p-4 sm:p-5 md:grid-cols-3 ${panneauOuvert ? 'grid' : 'hidden'}`}
        >
          <Field
            label="Catégorie"
            htmlFor="recherche-cat"
            className="min-w-0"
            showOptional={false}
          >
            <Select id="recherche-cat" value={cat} onChange={(e) => changeCategory(e.target.value)}>
              <option value="">Toutes les catégories</option>
              {cat && !selectedCategory && <option value={cat} hidden>Catégorie introuvable</option>}
              {categoryGroups.map(group => groups[group].length > 0 && (
                <optgroup key={group} label={categoryGroupLabels[group]}>
                  {groups[group].map(category => <option key={category.id} value={category.id}>{category.nom}</option>)}
                </optgroup>
              ))}
            </Select>
          </Field>
          <Field label="Tag" htmlFor="recherche-tag" className="min-w-0" showOptional={false}>
            <Select id="recherche-tag" value={tag} onChange={(e) => maj({ tag: e.target.value })}>
              <option value="">Tous les tags</option>
              {tag && !selectedTag && <option value={tag} hidden>Tag introuvable</option>}
              {publicContent.tags.map((t) => (
                <option key={t.id} value={t.id}>
                  #{t.nom}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="Année de publication"
            htmlFor="recherche-annee"
            className="min-w-0"
            showOptional={false}
          >
            <Select
              id="recherche-annee"
              value={annee}
              onChange={(e) => maj({ annee: e.target.value })}
            >
              <option value="">Toutes les années</option>
              {annee && !annees.includes(annee) && <option value={annee} hidden>Année indisponible</option>}
              {annees.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {/* Les critères restent accessibles quand le panneau est fermé. */}
        {reinitialisationDisponible && <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondaire" size="petit" onClick={reinitialiser}>
            <RotateCcw aria-hidden="true" className="h-4 w-4" />
            Réinitialiser
          </Button>
          {puces.map((p) => (
            <span
              key={p.label}
              className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-leaf-pale py-1 pl-3 pr-1.5 text-[0.875rem] font-bold text-forest"
            >
              <span className="min-w-0 [overflow-wrap:anywhere]">{p.label}</span>
              <button
                type="button"
                onClick={p.onRetirer}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-forest hover:bg-leaf hover:text-white"
                aria-label={`Retirer le critère ${p.label}`}
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </button>
            </span>
          ))}
        </div>}
      </form>

      <div className="mt-2"><ArticleCategories active={cat} filters={params} /></div>
      <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 ref={titreListe} tabIndex={-1} className="scroll-mt-24 text-xl text-forest [overflow-wrap:anywhere]">
            {titreResultats ?? selectedCategory?.nom ?? 'Résultats'}
          </h2>
          <p className="text-[0.9375rem] text-mist" role="status">
            {resultats.length === 0 ? 'Aucun article trouvé' :
              `${resultats.length.toLocaleString('fr-FR')} ${resultats.length === 1 ? 'article trouvé' : 'articles trouvés'}`}
          </p>
        </div>
        <Field label="Trier les résultats" htmlFor="recherche-tri" className="min-w-0 max-w-full" showOptional={false}>
          <Select id="recherche-tri" value={sortValue} onChange={event => {
            const patch = articleSortPatch(event.target.value)
            if (patch) maj(patch)
          }}>
            {sortValue === 'legacy-author' && <option value="legacy-author" hidden>Tri historique par auteur</option>}
            {articleSortOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </Select>
        </Field>
      </div>

      {visibles.length === 0 ? (
        <div className="mt-4">
          <EmptyState
            icon={SearchX}
            title={rechercheActive ? 'Aucun article ne correspond à votre recherche' : 'Aucun article publié pour le moment'}
            description={rechercheActive ? "Essayez avec d'autres mots-clés, ou retirez certains filtres pour élargir la recherche." : undefined}
            action={rechercheActive ? (
              <Button variant="secondaire" onClick={reinitialiser}>
                <RotateCcw aria-hidden="true" className="h-4 w-4" />
                Réinitialiser les critères
              </Button>
            ) : undefined}
          />
        </div>
      ) : (
        <>
          <ul className="mt-4 grid gap-6 sm:grid-cols-2 xl:grid-cols-3">
            {visibles.map((a, index) => (
              <li key={a.id} className="h-full min-w-0">
                <ArticleCard article={a} decorationIndex={index} />
              </li>
            ))}
          </ul>
          <Pagination
            page={pageCourante}
            totalPages={totalPages}
            onPageChange={(p) => {
              if (p === pageCourante) return
              pageDemandee.current = p
              maj({ page: String(p) })
            }}
            label="Pagination des articles"
          />
        </>
      )}
    </div>
  )
}
