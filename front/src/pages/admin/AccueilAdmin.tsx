import { useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowDown, ArrowUp, ImagePlus, Save, Trash2 } from 'lucide-react'
import { MediaPicker } from '../../components/admin/MediaPicker'
import { PageTextsForm } from '../../components/admin/PageTextsForm'
import { DurationField } from '../../components/admin/DurationField'
import { ContentImage } from '../../components/content/ContentImage'
import { NeutralArticleVisual } from '../../components/content/NeutralArticleVisual'
import { AdminPageHead } from '../../components/layout/AdminLayout'
import { Alert } from '../../components/ui/feedback'
import { Button, Field, Input, Select, Textarea } from '../../components/ui/form'
import { useToast } from '../../hooks/useToast'
import { authErrorMessage, protectedRequest } from '../../lib/auth'
import { mediaUrl } from '../../lib/assets'
import { useResource } from '../../lib/community'
import { publishedArticleOptionsPath, refreshAfterAdminChange } from '../../lib/content'
import type { PublishedArticleOption } from '../../lib/content'
import { bannerPages, defaultBanner, isBannerPage, maxBannerImages, validBannerHref } from '../../lib/homeBanner'
import type { AdminHomeBanner, BannerImage, HomeBannerResponse } from '../../lib/homeBanner'

type Destination = keyof typeof bannerPages | 'article' | 'external' | 'none' | 'advanced'

function savedDestination(banner: AdminHomeBanner): Destination {
  if (banner.buttonArticleId) return 'article'
  if (!banner.buttonHref) return 'none'
  if (isBannerPage(banner.buttonHref)) return banner.buttonHref
  return /^https:\/\//i.test(banner.buttonHref) ? 'external' : 'advanced'
}

export function AccueilAdmin() {
  const { data, error } = useResource<HomeBannerResponse<AdminHomeBanner>>('/admin/home-banner', true)
  if (error) return <Alert kind="erreur" title="Bannière indisponible">{error}</Alert>
  if (!data) return <p role="status">Chargement…</p>
  return <BannerForm initial={data.banner ?? {
    ...defaultBanner, images: [], buttonArticleId: null, defaultArticleCover: null,
  }} />
}

function BannerForm({ initial }: { initial: AdminHomeBanner }) {
  const [banner, setBanner] = useState(initial)
  const [destination, setDestination] = useState(() => savedDestination(initial))
  const [externalHref, setExternalHref] = useState(destination === 'external' ? initial.buttonHref : '')
  const [advancedHref, setAdvancedHref] = useState(destination === 'advanced' ? initial.buttonHref : '')
  const [picker, setPicker] = useState<{ replace?: string; cover?: true }>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const { toast } = useToast()
  const { images } = banner
  const { data: articles, error: articleError } = useResource<PublishedArticleOption[]>(
    destination === 'article' ? publishedArticleOptionsPath : undefined, true,
  )

  function update<K extends keyof AdminHomeBanner>(field: K, value: AdminHomeBanner[K]) {
    setBanner(previous => ({ ...previous, [field]: value }))
  }

  function setImages(next: BannerImage[]) {
    setBanner(previous => ({ ...previous, images: next }))
  }

  function move(index: number, offset: -1 | 1) {
    const next = [...images]
    const target = index + offset
    next[index] = images[target]
    next[target] = images[index]
    setImages(next)
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    const href = destination === 'external' ? externalHref : advancedHref
    if ((destination === 'external' || destination === 'advanced') && !validBannerHref(href, destination === 'external')) {
      setError(destination === 'external' ? 'Saisissez une adresse HTTPS valide.' : 'Saisissez un chemin interne ou une adresse HTTPS valide.')
      return
    }
    const buttonHref = destination === 'external' || destination === 'advanced' ? href.trim()
      : isBannerPage(destination) ? destination : ''
    setSaving(true)
    setError('')
    try {
      const saved = await protectedRequest<{ banner: AdminHomeBanner }>('/admin/home-banner', 'PATCH', {
        title: banner.title, description: banner.description, buttonLabel: banner.buttonLabel, buttonHref,
        buttonArticleId: destination === 'article' ? banner.buttonArticleId : null,
        imageIds: images.map(image => image.id),
        photoSeconds: banner.photoSeconds,
        defaultArticleCoverId: banner.defaultArticleCover?.id ?? null,
      })
      setBanner(saved.banner)
      await refreshAfterAdminChange()
      toast('Bannière de la page d’accueil enregistrée.')
    } catch (reason) {
      setError(authErrorMessage(reason))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <AdminPageHead titre="Page d’accueil" description="Modifiez la bannière, les titres des rubriques et le visuel par défaut des articles." />
      <form onSubmit={save} className="mx-auto max-w-5xl px-4 py-8 md:px-8">
        <fieldset disabled={saving} className="carte grid min-w-0 gap-5 p-4 sm:p-6">
          <h2 className="text-xl text-forest">Bannière</h2>
          <Field label="Titre" htmlFor="banner-title" required>
            <Input id="banner-title" required maxLength={120} value={banner.title} onChange={event => update('title', event.target.value)} />
          </Field>
          <Field label="Texte de présentation" htmlFor="banner-description" required>
            <Textarea id="banner-description" required maxLength={600} value={banner.description} onChange={event => update('description', event.target.value)} />
          </Field>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Destination du bouton" htmlFor="banner-destination" required>
              <Select id="banner-destination" value={destination} onChange={event => setDestination(event.target.value as Destination)}>
                {Object.entries(bannerPages).map(([route, label]) => <option key={route} value={route}>{label}</option>)}
                <option value="article">Un article publié</option>
                <option value="external">Un site externe</option>
                <option value="none">Aucun bouton</option>
                <option value="advanced">Autre destination (avancé)</option>
              </Select>
            </Field>
            {destination !== 'none' && (
              <Field label="Libellé du bouton" htmlFor="banner-button" required>
                <Input id="banner-button" required maxLength={60} value={banner.buttonLabel} onChange={event => update('buttonLabel', event.target.value)} />
              </Field>
            )}
            {destination === 'article' && (
              <Field label="Article publié" htmlFor="banner-article" required className="sm:col-span-2">
                <Select id="banner-article" required value={banner.buttonArticleId ?? ''}
                  onChange={event => update('buttonArticleId', event.target.value || null)}>
                  <option value="">{articles ? 'Choisir un article' : 'Chargement des articles…'}</option>
                  {banner.buttonArticleId && !articles?.some(article => article.id === banner.buttonArticleId) && (
                    <option value={banner.buttonArticleId}>{articles ? 'Destination actuelle · article non publié' : 'Article actuel'}</option>
                  )}
                  {articles?.map(article => <option key={article.id} value={article.id}>{article.titre}</option>)}
                </Select>
                {articleError && <p role="alert" className="text-brique">La liste des articles est indisponible.</p>}
                {articles?.length === 0 && <p className="text-mist">Aucun article publié.</p>}
              </Field>
            )}
            {(destination === 'external' || destination === 'advanced') && (
              <Field label={destination === 'external' ? 'Adresse du site (HTTPS)' : 'Chemin interne ou adresse HTTPS'}
                htmlFor="banner-href" required className="sm:col-span-2">
                <Input id="banner-href" required maxLength={2048} type={destination === 'external' ? 'url' : 'text'}
                  value={destination === 'external' ? externalHref : advancedHref}
                  onChange={event => (destination === 'external' ? setExternalHref : setAdvancedHref)(event.target.value)} />
              </Field>
            )}
          </div>
          <section aria-labelledby="banner-images" className="grid gap-3 border-t border-line pt-5">
            <h3 id="banner-images" className="text-lg text-forest">Photos de la bannière</h3>
            {images.length ? (
              <ol aria-label="Ordre des photos" className="grid gap-2">
                {images.map((image, index) => (
                  <li key={image.id} className="flex min-w-0 flex-wrap items-center gap-3 rounded-lg bg-sand p-2">
                    <ContentImage src={mediaUrl(image.file)} alt="" className="h-16 w-24 rounded-lg object-cover" />
                    <p className="min-w-0 flex-1 font-bold [overflow-wrap:anywhere]">{image.nom}</p>
                    <div className="flex flex-wrap gap-1">
                      <Button size="petit" variant="secondaire" disabled={index === 0} aria-label={`Monter ${image.nom}`} onClick={() => move(index, -1)}>
                        <ArrowUp aria-hidden="true" className="h-4 w-4" />
                      </Button>
                      <Button size="petit" variant="secondaire" disabled={index === images.length - 1} aria-label={`Descendre ${image.nom}`} onClick={() => move(index, 1)}>
                        <ArrowDown aria-hidden="true" className="h-4 w-4" />
                      </Button>
                      <Button size="petit" variant="secondaire" aria-label={`Remplacer ${image.nom}`} onClick={() => setPicker({ replace: image.id })}>Remplacer</Button>
                      <Button size="petit" variant="fantome" aria-label={`Retirer ${image.nom}`} onClick={() => setImages(images.filter(item => item.id !== image.id))}>
                        <Trash2 aria-hidden="true" className="h-4 w-4" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ol>
            ) : <p className="text-mist">Aucune photo sélectionnée. La bannière s’affiche sur fond vert.</p>}
            <Button size="petit" variant="secondaire" className="justify-self-start" disabled={images.length >= maxBannerImages}
              onClick={() => setPicker({})}>
              <ImagePlus aria-hidden="true" className="h-5 w-5" /> Ajouter des photos
            </Button>
            <DurationField id="banner-seconds" label="Temps d’affichage des photos"
              hint="Durée pendant laquelle chaque photographie reste affichée avant la suivante."
              value={banner.photoSeconds} min={3} max={15} onChange={value => update('photoSeconds', value)} />
          </section>
          <section aria-labelledby="article-default-cover" className="grid gap-3 border-t border-line pt-5">
            <h3 id="article-default-cover" className="text-lg text-forest">Image par défaut des articles</h3>
            {banner.defaultArticleCover ? (
              <ContentImage src={mediaUrl(banner.defaultArticleCover.file)} alt="" matchBackground className="h-28 w-48 rounded-lg bg-sand object-contain" />
            ) : <NeutralArticleVisual className="h-28 w-48 rounded-lg" />}
            <p>{banner.defaultArticleCover?.nom ?? 'Visuel neutre'}</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondaire" size="petit" onClick={() => setPicker({ cover: true })}>Choisir une image</Button>
              <Button variant="fantome" size="petit" disabled={!banner.defaultArticleCover}
                onClick={() => update('defaultArticleCover', null)}>Utiliser le visuel neutre</Button>
            </div>
          </section>
          {error && <Alert kind="erreur" title="Bannière non enregistrée">{error}</Alert>}
          <Button type="submit" className="justify-self-start">
            <Save aria-hidden="true" className="h-5 w-5" /> {saving ? 'Enregistrement…' : 'Enregistrer la bannière'}
          </Button>
        </fieldset>
      </form>
      {/* Formulaire distinct : les textes ont leur propre enregistrement, sans toucher à la bannière. */}
      <div className="mx-auto max-w-5xl px-4 pb-8 md:px-8">
        <PageTextsForm page="HOME" titre="Titres des rubriques"
          description="Titres affichés au-dessus des rubriques de la page d’accueil et encadré de présentation de l’association."
          labels={{
            featuredTitle: { label: 'Titre de la rubrique « à la une »', hint: 'Affiché au-dessus du carrousel des articles mis en avant.' },
            recentTitle: { label: 'Titre de la rubrique des dernières actualités' },
            associationTitle: { label: 'Titre de l’encadré de présentation de l’association', hint: 'Encadré affiché en bas de la page.' },
            associationText: { label: 'Texte de l’encadré de présentation de l’association', hint: 'Laissez vide pour n’afficher que le titre et le bouton.' },
          }} />
      </div>
      {picker && <MediaPicker open onClose={() => setPicker(undefined)} multiple
        titre={picker.cover ? 'Choisir l’image par défaut des articles' : picker.replace ? 'Remplacer la photo' : 'Choisir les photos de la bannière'}
        limit={picker.cover || picker.replace ? 1 : maxBannerImages - images.length}
        excludedIds={picker.cover ? [] : images.map(image => image.id)}
        onChoose={selection => {
          const chosen = selection.map(({ id, nom, thumbnail }) => ({ id, nom, file: thumbnail }))
          if (picker.cover) update('defaultArticleCover', chosen[0] ?? null)
          else setImages(picker.replace ? images.map(image => image.id === picker.replace ? chosen[0] ?? image : image) : [...images, ...chosen])
        }} />}
    </>
  )
}
