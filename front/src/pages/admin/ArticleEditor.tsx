import { ContentImage } from '../../components/content/ContentImage'
import { NeutralArticleVisual } from '../../components/content/NeutralArticleVisual'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  CalendarClock,
  ExternalLink,
  Eye,
  FileText,
  Paperclip,
  Pencil,
  Save,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react'
import type { Article, Category, PublicNameFormat } from '../../types'
import { ApiError, useCurrentUser } from '../../lib/auth'
import { discardRecovery, pauseRecovery, readRecovery, storeRecovery, usePendingRecovery } from '../../lib/editor-recovery'
import type { EditorialFields, EditorRecovery } from '../../lib/editor-recovery'
import { publicNameOptions } from '../../lib/publicName'
import { db, rememberMedia, useDb } from '../../lib/contentStore'
import { articleAction, saveArticle, useAdminArticle, useContentAction } from '../../lib/content'
import { articleAuthorLabel, articleExcerpt, firstArticleImage, getMedia } from '../../lib/selectors'
import { articleDate, formatArticleDate, parisDay } from '../../lib/article-date'
import { toInputDateTime, formatDateTime } from '../../lib/format'
import { mediaUrl } from '../../lib/assets'
import { publishedArticlePath } from '../../lib/article-navigation'
import { editableArticleBlocks } from '../../lib/mapBlocks'
import { AdminPageHead } from '../../components/layout/AdminLayout'
import { TrailDetails } from '../../components/content/TrailDetails'
import { BlockEditor } from '../../components/admin/BlockEditor'
import { MediaPicker } from '../../components/admin/MediaPicker'
import { QuickClassification } from '../../components/admin/QuickClassification'
import { CategoryEditDialog } from '../../components/admin/CategoryEditDialog'
import { CategoryVisualMark } from '../../components/content/CategoryVisualMark'
import { ArticleStatutBadge } from '../../components/content/ArticleCard'
import { BlockView, estLienAutorise, youtubeId } from '../../components/content/BlockRenderer'
import { formattingError } from '../../lib/richText'
import { Button, Field, Input, Select, buttonClasses } from '../../components/ui/form'
import { ConfirmDialog, Modal } from '../../components/ui/overlay'
import { Alert } from '../../components/ui/feedback'
import { useToast } from '../../hooks/useToast'

function useArticleListOrigin() {
  const { state } = useLocation()
  const origin: unknown = state?.from
  return typeof origin === 'string' && (origin === '/admin/articles' || origin.startsWith('/admin/articles?'))
    ? origin : '/admin/articles'
}

/** Éditeur d'article basé sur les blocs (§18) + workflow de publication (§20).
 *  Ergonomie (brief V3 §4) : zone centrale dédiée au titre et au contenu,
 *  barre d'actions collante toujours accessible, panneau latéral de
 *  paramètres repliable sur mobile. */
export function ArticleEditor() {
  const { id } = useParams()
  const user = useCurrentUser()
  const { article: existant, status, error, refresh } = useAdminArticle(id)
  const articleKey = id ?? 'nouveau'
  useLayoutEffect(() => {
    if (user && (status === 'missing' || existant?.statut === 'corbeille'))
      discardRecovery(user.id, articleKey)
  }, [articleKey, existant?.statut, status, user])
  if (status === 'checking') return <p className="mx-auto max-w-3xl px-4 py-16" role="status">Recherche de l’article…</p>
  if (status === 'missing') return <ArticleIntrouvable />
  if (status === 'error') return <ArticleLoadError error={error} retry={refresh} />
  if (!user || user.role !== 'administrateur' || user.statut !== 'actif') return null
  return <RecoverableEditor key={`${user.id}:${articleKey}`} owner={user.id} articleKey={articleKey} existant={existant} />
}

function ArticleLoadError({ error, retry }: { error?: string; retry: () => Promise<void> }) {
  return <div className="mx-auto max-w-3xl px-4 py-16">
    <Alert kind="erreur" title="Impossible de charger l’article">
      <p>{error}</p>
      <Button variant="secondaire" onClick={() => void retry()}>Réessayer</Button>
    </Alert>
  </div>
}

function ArticleIntrouvable() {
  const origin = useArticleListOrigin()
  return (
    <div className="mx-auto max-w-3xl px-4 py-16">
      <Alert kind="erreur" title="Article introuvable">
        <p>Cet article n'existe pas ou a été supprimé définitivement.</p>
      </Alert>
      <p className="mt-4">
        <Link to={origin} className={buttonClasses('secondaire')}>
          <ArrowLeft aria-hidden="true" className="h-5 w-5" />
          Retour à la liste des articles
        </Link>
      </p>
    </div>
  )
}

function RecoverableEditor({ owner, articleKey, existant }: { owner: string; articleKey: string; existant?: Article }) {
  const pending = usePendingRecovery(owner, articleKey)
  const [offer, setOffer] = useState(existant?.statut !== 'corbeille' && pending)
  const [restored, setRestored] = useState<EditorRecovery>()
  function abandon() {
    discardRecovery(owner, articleKey)
    setOffer(false)
  }
  if (offer && pending) return <Modal open title="Reprendre votre rédaction" onClose={abandon} preventClose footer={<>
    <Button variant="blanc" onClick={abandon}>Abandonner les modifications</Button>
    <Button onClick={() => {
      const current = readRecovery(owner, articleKey)
      for (const media of current?.media ?? []) rememberMedia(media)
      setRestored(current)
      setOffer(false)
    }}>Reprendre ma rédaction</Button>
  </>}>
    <p>Des modifications non enregistrées ont été conservées temporairement dans cet onglet.</p>
  </Modal>
  return <ArticleForm existant={existant} owner={owner} articleKey={articleKey} restored={restored} />
}

function editorialFields(article?: Article, defaultFormat: PublicNameFormat = 'INITIAL'): EditorialFields {
  return {
    titre: article?.titre ?? '',
    blocks: editableArticleBlocks(article),
    categorieIds: article?.categorieIds ?? [],
    tagIds: article?.tagIds ?? [],
    authorNameFormat: article?.authorNameFormat ?? defaultFormat,
    coverMediaId: article?.coverMediaId ?? null,
    editorialDate: article?.editorialDate ? parisDay(article.editorialDate) : null,
    dateProgrammation: article?.programmeAt ? toInputDateTime(article.programmeAt) : '',
  }
}

function recoveryMedia(fields: EditorialFields) {
  const ids = new Set([fields.coverMediaId, ...fields.blocks.flatMap(block => [block.mediaId, ...(block.slides ?? []).map(slide => slide.mediaId)])])
  return [...ids].flatMap(id => {
    const media = getMedia(id)
    return media ? [media] : []
  })
}

function ArticleForm({ existant, owner, articleKey, restored }: {
  existant?: Article; owner: string; articleKey: string; restored?: EditorRecovery
}) {
  const origin = useArticleListOrigin()
  const user = useCurrentUser()
  const navigate = useNavigate()
  const { toast } = useToast()
  const effectuer = useContentAction()
  const nouveau = !existant

  const [initial] = useState(() => editorialFields(existant, user?.publicNameFormat))
  const [draftId] = useState(() => restored?.draftId ?? crypto.randomUUID())
  const [revision, setRevision] = useState(restored ? restored.revision : existant?.revision)
  const [baseline, setBaseline] = useState(() => JSON.stringify(initial))
  const [conflict, setConflict] = useState(false)
  const values = restored?.fields ?? initial
  const [titre, setTitre] = useState(values.titre)
  const [blocks, setBlocks] = useState(values.blocks)
  const [revisionBlocs, setRevisionBlocs] = useState(0)
  const [gpxEnCours, setGpxEnCours] = useState<string[]>([])
  const [champsDureeInvalides, setChampsDureeInvalides] = useState<Record<string, string | undefined>>({})
  const [saving, setSaving] = useState(false)
  const [validation, setValidation] = useState<'draft' | 'publish' | 'schedule' | 'reprogram' | null>(null)
  const [categorieIds, setCategorieIds] = useState(values.categorieIds)
  const [editingCategory, setEditingCategory] = useState<Category>()
  const categoryTrigger = useRef<HTMLButtonElement>()
  const [tagIds, setTagIds] = useState(values.tagIds)
  const [authorNameFormat, setAuthorNameFormat] = useState<PublicNameFormat>(
    values.authorNameFormat ?? 'INITIAL',
  )
  const authorOptions = existant?.authorNameOptions ?? publicNameOptions(user?.prenom ?? '', user?.nom ?? '')
  const [coverMediaId, setCoverMediaId] = useState(values.coverMediaId)
  const [pickerCouverture, setPickerCouverture] = useState(false)
  const [editorialDate, setEditorialDate] = useState(values.editorialDate)
  const [parisToday] = useState(() => parisDay(new Date()))
  const [dateProgrammation, setDateProgrammation] = useState(values.dateProgrammation)
  const [corbeilleConfirme, setCorbeilleConfirme] = useState(false)
  const [quitterVersPublic, setQuitterVersPublic] = useState(false)
  /** Panneau de paramètres : replié par défaut sur mobile, toujours visible sur ordinateur */
  const [parametresOuverts, setParametresOuverts] = useState(false)

  const enCorbeille = existant?.statut === 'corbeille'
  const fields = useMemo<EditorialFields>(() => ({
    titre, blocks, categorieIds, tagIds, authorNameFormat, coverMediaId, editorialDate, dateProgrammation,
  }), [titre, blocks, categorieIds, tagIds, authorNameFormat, coverMediaId, editorialDate, dateProgrammation])
  const serialized = useMemo(() => JSON.stringify(fields), [fields])
  const latest = useRef(fields)
  const tooLarge = serialized.length > 8_000_000
  const versionChanged = conflict || Boolean(existant && revision !== existant.revision)
  useLayoutEffect(() => {
    latest.current = fields
    if (serialized === baseline || enCorbeille) discardRecovery(owner, articleKey)
    else if (!tooLarge) storeRecovery({ owner, articleKey, draftId, revision, fields, media: recoveryMedia(fields) })
  }, [owner, articleKey, draftId, revision, fields, serialized, baseline, enCorbeille, tooLarge])
  useLayoutEffect(() => () => pauseRecovery(owner, articleKey), [owner, articleKey])
  const actionsBloquees = saving || gpxEnCours.length > 0 || versionChanged
  const dateId = existant?.statut === 'programme' ? 'art-prog-reprog' : 'art-prog'
  const publicPath = publishedArticlePath(existant)
  const modifie = serialized !== baseline

  /** Ouvre la version en ligne dans le même onglet, sans enregistrer ni publier la rédaction en cours. */
  function voirArticlePublie() {
    if (!publicPath) return
    if (modifie) setQuitterVersPublic(true)
    else navigate(publicPath)
  }
  const boutonPublic = (taille: 'petit' | 'normal') => publicPath ? (
    <Button size={taille} variant="blanc" onClick={voirArticlePublie} disabled={saving}>
      <ExternalLink aria-hidden="true" className={taille === 'petit' ? 'h-4 w-4' : 'h-5 w-5'} />
      Voir l’article publié
    </Button>
  ) : null

  function verifier(mode: typeof validation) {
    const errors: Record<string, string> = {}
    if (!mode) return errors
    if ((mode === 'schedule' || mode === 'reprogram') && !(new Date(dateProgrammation).getTime() > Date.now()))
      errors[dateId] = 'Choisissez une date et une heure de publication futures.'
    if (mode === 'reprogram') return errors
    if (editorialDate && editorialDate > parisDay(new Date()) && editorialDate !== initial.editorialDate)
      errors['art-date-editoriale'] = 'Choisissez une date passée ou la date du jour.'
    const publication = mode !== 'draft' || existant?.statut === 'programme'
    if (publication && !titre.trim()) errors['art-titre'] = 'Renseignez le titre de l’article.'
    for (const block of blocks) {
      const richError = formattingError(block.format)
      if (richError) errors[`blk-${block.id}`] = richError
      const url = block.url?.trim() ?? ''
      if (block.type === 'image' && (!block.mediaId || (!block.decorative && !block.alt?.trim())))
        errors[`blk-alt-${block.id}`] = 'Choisissez une image et renseignez son texte alternatif.'
      if (block.type === 'carrousel') {
        const slides = block.slides ?? []
        if (publication && slides.length < 2) errors[`blk-${block.id}-slides`] = 'Ajoutez au moins deux images au carrousel.'
        slides.forEach((slide, index) => {
          if (!slide.decorative && !slide.alt.trim()) errors[`blk-${block.id}-slide-${index}-alt`] = 'Renseignez le texte alternatif de l’image.'
        })
      }
      if (block.type === 'pdf') {
        if (!block.mediaId || !block.text?.trim()) errors[`blk-${block.id}-pdf-title`] = 'Choisissez un PDF et renseignez son titre.'
        else if (block.pdf?.display === false && block.pdf.download === false)
          errors[`blk-${block.id}-pdf-access`] = 'Activez la consultation ou le téléchargement.'
      }
      if (block.type === 'document' && publication && !block.document?.items.length)
        errors[`blk-${block.id}-documents`] = 'Ajoutez au moins un document.'
      if (block.type === 'video' && (url ? !youtubeId(url) : publication))
        errors[`blk-${block.id}`] = url ? 'Saisissez une adresse YouTube valide.' : 'Renseignez l’adresse de la vidéo YouTube.'
      if (block.type === 'lien' && (url ? !estLienAutorise(url) : publication))
        errors[`blk-url-${block.id}`] = url ? 'Saisissez une adresse de lien valide.' : 'Renseignez l’adresse du lien.'
      if (block.type === 'liste' && !block.format?.richItems) {
        const items = block.items?.filter(item => item.trim()) ?? []
        if (items.length > 100 || items.some(item => Array.from(item).length > 4000))
          errors[`blk-${block.id}`] = 'Limitez la liste à 100 éléments de 4 000 caractères chacun.'
      }
      if (block.type === 'randonnee') {
        const champDureeInvalide = champsDureeInvalides[block.id]
        if (champDureeInvalide) errors[champDureeInvalide] = 'Vérifiez la durée de la randonnée.'
        if (publication && !block.trail?.name.trim()) errors[`blk-${block.id}-name`] = 'Renseignez le nom du parcours.'
        if (publication && !block.mediaId) errors[`blk-${block.id}-file`] = 'Importez ou choisissez un fichier GPX.'
        const trail = block.trail
        if (trail) {
          for (const champ of ['distance', 'elevationGain', 'elevationLoss'] as const) {
            if (trail[champ] != null && trail[champ] < 0)
              errors[`blk-${block.id}-${champ}`] = 'Saisissez un nombre positif ou nul.'
          }
          if (trail.durationSeconds != null && (!Number.isSafeInteger(trail.durationSeconds) || trail.durationSeconds < 0))
            errors[`blk-${block.id}-duration-hours`] = 'Vérifiez la durée de la randonnée.'
          if (trail.elevationMin != null && trail.elevationMax != null && trail.elevationMax < trail.elevationMin)
            errors[`blk-${block.id}-elevationMax`] = 'Saisissez une altitude supérieure ou égale au minimum.'
          if (trail.departureAt && trail.arrivalAt && Date.parse(trail.arrivalAt) < Date.parse(trail.departureAt))
            errors[`blk-${block.id}-arrivalAt`] = 'Saisissez une arrivée postérieure ou égale au départ.'
        }
      }
      if (block.type === 'localisation') {
        const { latitude, longitude } = block.location ?? {}
        if ((latitude != null && Math.abs(latitude) > 90) || (longitude != null && Math.abs(longitude) > 180))
          errors[`blk-${block.id}-latitude`] = 'Saisissez une latitude entre −90 et 90 et une longitude entre −180 et 180.'
        else if (publication && (latitude == null || longitude == null))
          errors[`blk-${block.id}-latitude`] = 'Placez le marqueur en recherchant l’adresse ou en saisissant les coordonnées.'
      }
    }
    return errors
  }

  const erreurs = verifier(validation)
  const soumettre = (mode: NonNullable<typeof validation>, action: () => Promise<void>) => effectuer(async () => {
    if (actionsBloquees) return
    const premierChamp = Object.keys(verifier(mode))[0]
    if (premierChamp) {
      setValidation(mode)
      if (premierChamp === dateId) setParametresOuverts(true)
      requestAnimationFrame(() => document.getElementById(premierChamp)?.focus())
      return
    }
    setValidation(null)
    setSaving(true)
    try {
      await action()
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) setConflict(true)
      throw error
    } finally {
      setSaving(false)
    }
  })
  const sauver = async () => {
    const { dateProgrammation: _date, ...payload } = fields
    const saved = await saveArticle(payload, existant?.id, existant ? { expectedRevision: revision } : { draftId })
    const after = latest.current
    if (saved.alreadyCreated || (nouveau && after !== fields)) {
      storeRecovery({
        owner, articleKey: saved.id, draftId, revision: saved.alreadyCreated ? undefined : saved.revision,
        fields: after, media: recoveryMedia(after),
      })
      pauseRecovery(owner, saved.id)
    } else discardRecovery(owner, articleKey)
    if (saved.alreadyCreated) {
      navigate(`/admin/articles/${saved.id}`, { replace: true, state: { from: origin } })
      throw new ApiError(409, 'Ce brouillon existe déjà. Comparez les modifications conservées avec la version enregistrée.')
    }
    setRevision(saved.revision)
    setBaseline(serialized)
    return saved
  }
  const enregistrer = () => soumettre('draft', async () => {
    const article = await sauver()
    if (nouveau) navigate(`/admin/articles/${article.id}`, { replace: true, state: { from: origin } })
    toast(existant?.statut === 'publie'
      ? 'Version de travail enregistrée. La version publique reste visible.'
      : 'Article enregistré.')
  })
  const previsualiser = () => soumettre('draft', async () => {
    const article = await sauver()
    navigate(`/admin/articles/${article.id}/preview`, { state: { from: origin } })
  })
  const publier = () => soumettre('publish', async () => {
    const article = await sauver()
    if (nouveau) navigate(`/admin/articles/${article.id}`, { replace: true, state: { from: origin } })
    const published = await articleAction(article.id, 'publish', { expectedRevision: article.revision })
    if (published) setRevision(published.revision)
    toast('Article publié.')
  })
  const annuler = () => effectuer(async () => {
    if (!existant) return
    const article = existant.publicSnapshot
      ? await articleAction(existant.id, 'discard-work', { confirmed: true, expectedRevision: revision }) : existant
    if (!article) return
    const reset = editorialFields(article, user?.publicNameFormat)
    discardRecovery(owner, articleKey)
    setRevision(article.revision)
    setBaseline(JSON.stringify(reset))
    setTitre(reset.titre)
    setBlocks(reset.blocks)
    setRevisionBlocs(revision => revision + 1)
    setChampsDureeInvalides({})
    setCategorieIds(article.categorieIds)
    setTagIds(article.tagIds)
    setAuthorNameFormat(article.authorNameFormat ?? 'FULL')
    setCoverMediaId(reset.coverMediaId)
    setDateProgrammation(reset.dateProgrammation)
    setEditorialDate(reset.editorialDate)
    setValidation(null)
    toast('Modifications annulées. La version publique reste inchangée.', 'info')
  })
  const programmer = (sauverAvant: boolean) => soumettre(sauverAvant ? 'schedule' : 'reprogram', async () => {
    if (!existant) return
    const saved = sauverAvant ? await sauver() : null
    const scheduled = await articleAction(existant.id, 'schedule', {
      at: new Date(dateProgrammation).toISOString(), expectedRevision: saved?.revision ?? revision,
    })
    if (scheduled) {
      setRevision(scheduled.revision)
      if (!sauverAvant) setBaseline(previous => JSON.stringify({ ...JSON.parse(previous) as EditorialFields, dateProgrammation }))
    }
    toast('Programmation enregistrée.')
  })

  const cover = coverMediaId ? getMedia(coverMediaId) : undefined

  const statutBadge = existant ? <ArticleStatutBadge statut={existant.statut} />
    : <span className="font-bold">Nouveau brouillon</span>

  return (
    <>
      {tooLarge && <Alert kind="attention" title="Rédaction volumineuse">
        Enregistrez le brouillon. La récupération temporaire ne couvre pas les dernières modifications.
      </Alert>}
      {versionChanged && !saving && <Alert kind="attention" title="La version enregistrée a changé">
        <p>Consultez la dernière version dans un autre onglet. Votre rédaction est conservée ici.</p>
        <Button size="petit" variant="secondaire" className="mt-2" onClick={() => {
          if (!existant?.revision) return
          setRevision(existant.revision)
          setConflict(false)
        }}>Autoriser le remplacement par ma rédaction</Button>
      </Alert>}
      <AdminPageHead
        titre={nouveau ? 'Nouvel article' : `Modifier : ${existant?.titre ?? ''}`}
        description={
          existant?.statut === 'publie'
            ? 'Article publié : la version publique reste visible en ligne. Vos modifications sont préparées comme une nouvelle version et ne deviendront publiques qu\'après validation.'
            : existant?.statut === 'programme'
              ? `Article programmé : publication automatique le ${formatDateTime(existant.programmeAt)}. Le contenu peut être modifié directement ; la modification de la programmation est une action distincte.`
              : existant?.statut === 'corbeille'
                ? 'Article dans la corbeille : non visible publiquement. Restaurez-le depuis la liste des articles.'
                : 'Brouillon : non visible publiquement.'
        }
      />

      {/* Barre d'actions collante dès 1024 px. En dessous, elle occupe plusieurs lignes et masquerait
          l’éditeur et le menu d’ajout ; Enregistrer et Prévisualiser restent aussi disponibles sous le contenu. */}
      {!enCorbeille ? (
        <div className="relative z-30 border-b border-admin-line bg-white/95 shadow-sm backdrop-blur lg:sticky lg:top-0">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3 md:px-8">
            <Link to={origin} className={buttonClasses('blanc', 'petit')}>
              <ArrowLeft aria-hidden="true" className="h-4 w-4" />
              Retour
            </Link>
            <span className="mr-auto flex items-center gap-2">{statutBadge}</span>
            <Button size="petit" onClick={() => enregistrer()} disabled={actionsBloquees}>
              <Save aria-hidden="true" className="h-4 w-4" />
              {existant?.statut === 'publie' ? 'Enregistrer la version' : 'Enregistrer le brouillon'}
            </Button>
            <Button
              size="petit"
              variant="secondaire"
              onClick={previsualiser} disabled={actionsBloquees}
            >
              <Eye aria-hidden="true" className="h-4 w-4" />
              Prévisualiser
            </Button>
            {boutonPublic('petit')}
            {existant?.statut === 'publie' ? (
              <>
                <Button
                  size="petit"
                  onClick={publier} disabled={actionsBloquees}
                >
                  Valider la nouvelle version
                </Button>
                <Button
                  size="petit"
                  variant="blanc"
                  onClick={annuler}
                  disabled={actionsBloquees}
                >
                  Annuler les modifications
                </Button>
              </>
            ) : null}
            {existant?.statut === 'brouillon' || nouveau ? (
              <Button
                size="petit"
                variant="ocre"
                onClick={publier}
                disabled={actionsBloquees}
              >
                Publier
              </Button>
            ) : null}
            <Button
              size="petit"
              variant="danger"
              onClick={() => setCorbeilleConfirme(true)}
              disabled={nouveau || actionsBloquees}
            >
              <Trash2 aria-hidden="true" className="h-4 w-4" />
              Corbeille
            </Button>
          </div>
        </div>
      ) : null}

      <div className="mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)] gap-8 px-4 py-8 md:px-8 xl:grid-cols-[minmax(0,1fr)_20rem]">
        {/* Colonne principale : titre + contenu par blocs */}
        <div className="flex min-w-0 flex-col gap-6">
          {enCorbeille ? (
            <>
              <Alert kind="attention" title="Cet article est dans la corbeille">
                <p>
                  Il n'est plus visible publiquement et n'apparaît plus dans les recherches. Ses
                  données et ses commentaires sont conservés. La restauration (brouillon ou publié)
                  se fait depuis la liste des articles.
                </p>
              </Alert>
              <p>
                <Link to="/admin/articles?onglet=corbeille" className={buttonClasses('secondaire')}>
                  <ArrowLeft aria-hidden="true" className="h-5 w-5" />
                  Retour à la liste
                </Link>
              </p>
            </>
          ) : null}
          {existant?.publicSnapshot ? (
            <Alert kind="info" title="Version en préparation">
              <p>
                Vous modifiez une nouvelle version de l'article. La version actuellement publiée
                reste visible par le public tant que vous n'avez pas validé la nouvelle version.
                Utilisez « Valider la nouvelle version » dans la barre d'actions pour la remplacer,
                ou « Annuler les modifications » pour revenir à la version publiée.
              </p>
            </Alert>
          ) : null}

          <div className="carte p-4 sm:p-6">
            <Field
              label="Titre de l'article"
              htmlFor="art-titre"
              required
              error={erreurs['art-titre']}
            >
              <Input
                id="art-titre"
                value={titre}
                maxLength={255}
                invalid={Boolean(erreurs['art-titre'])}
                describedBy={erreurs['art-titre'] ? 'art-titre-err' : undefined}
                onChange={(e) => setTitre(e.target.value)}
                placeholder="Exemple : fête du village, assemblée générale…"
                className="text-lg"
              />
            </Field>
            <p className="mt-2 text-[0.875rem] text-mist">
              L'année de l'article sera déterminée automatiquement à partir de sa date de
              publication : elle n'est jamais saisie séparément.
            </p>
          </div>

          <section className="carte p-4 sm:p-6">
            <h2 className="text-xl text-forest">Résumé automatique</h2>
            <p className="mt-2 break-words text-mist">{articleExcerpt(blocks) || 'Le premier paragraphe fournit l’extrait affiché dans les actualités.'}</p>
          </section>

          <section className="carte min-w-0 p-4 sm:p-6">
            <h2 className="text-xl text-forest">Image de couverture</h2>
            {/* Priorité (§22) : couverture choisie > première image du contenu > visuel par défaut */}
            {cover ? (
              <figure className="mt-3">
                <ContentImage src={mediaUrl(cover.file)} alt={cover.alt}
                  className="aspect-video w-full rounded-xl border border-line bg-sand object-contain" />
                {(cover.fromPdf || cover.alt) && <figcaption className="mt-2 break-words text-sm text-mist">
                  {cover.fromPdf && <span className="block">Première page du PDF · {cover.nom}</span>}
                  {cover.alt && <span className="block">Texte alternatif · {cover.alt}</span>}
                </figcaption>}
              </figure>
            ) : (
              <p className="mt-3 rounded-xl border border-dashed border-line bg-sand p-4 text-mist">
                La première image du contenu sert de couverture si elle existe. Sinon, les listes utilisent la couverture ou le visuel de la catégorie, puis le visuel par défaut du site.
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="secondaire" size="petit" disabled={actionsBloquees || enCorbeille} onClick={() => setPickerCouverture(true)}>
                <Paperclip aria-hidden="true" className="h-4 w-4" />
                {coverMediaId ? 'Remplacer la couverture' : 'Choisir une couverture'}
              </Button>
              {coverMediaId && <Button variant="fantome" size="petit" disabled={actionsBloquees || enCorbeille} onClick={() => setCoverMediaId(null)}>
                Retirer la couverture
              </Button>}
            </div>
          </section>

          <fieldset className="carte min-w-0 p-4 sm:p-6" disabled={enCorbeille || saving}>
            <BlockEditor key={revisionBlocs} article blocks={blocks} onChange={setBlocks} errors={erreurs}
              onTrailDurationError={(id, champ) => setChampsDureeInvalides(champs => ({ ...champs, [id]: champ }))}
              onTrailBusy={(id, busy) => setGpxEnCours(ids => busy ? [...ids, id] : ids.filter(item => item !== id))} />
          </fieldset>

          {/* Réafficher la barre d'actions en fin de contenu : éviter de
              remonter tout l'article pour enregistrer ou publier */}
          {!enCorbeille ? (
            <div className="flex flex-wrap gap-3">
              <Button onClick={() => enregistrer()} disabled={actionsBloquees}>
                <Save aria-hidden="true" className="h-5 w-5" />
                {existant?.statut === 'publie' ? 'Enregistrer la version' : 'Enregistrer le brouillon'}
              </Button>
              <Button
                variant="secondaire"
                onClick={previsualiser}
                disabled={actionsBloquees}
              >
                <Eye aria-hidden="true" className="h-5 w-5" />
                Prévisualiser
              </Button>
              {boutonPublic('normal')}
            </div>
          ) : null}
        </div>

        {/* Panneau de paramètres repliable sous 1280 px : à côté de la barre latérale admin, deux colonnes rendraient l’éditeur trop étroit (brief V3 §4) */}
        <div className="flex min-w-0 flex-col gap-4">
          <button
            type="button"
            onClick={() => setParametresOuverts((o) => !o)}
            aria-expanded={parametresOuverts}
            aria-controls="panneau-parametres"
            className="inline-flex min-h-[48px] items-center justify-between gap-2 rounded-xl border border-line bg-white px-4 font-bold text-forest hover:bg-leaf-pale xl:hidden"
          >
            <span className="inline-flex items-center gap-2">
              <SlidersHorizontal aria-hidden="true" className="h-5 w-5" />
              Paramètres de l'article
            </span>
            {parametresOuverts ? (
              <X aria-hidden="true" className="h-5 w-5" />
            ) : (
              <span className="rounded-full bg-sand-dark px-2 py-0.5 text-[0.8125rem]">
                Afficher
              </span>
            )}
          </button>

          <aside
            id="panneau-parametres"
            aria-label="Propriétés de l'article"
            className={`${parametresOuverts ? 'flex' : 'hidden'} flex-col gap-6 xl:flex`}
          >
            <section className="carte p-4 sm:p-6">
            <Field label="Date de publication (facultatif)" htmlFor="art-date-editoriale"
              hint="Si aucune date n’est renseignée, la date de création de l’article sera utilisée."
              error={erreurs['art-date-editoriale']}>
              <Input id="art-date-editoriale" type="date" value={editorialDate ?? ''}
                max={initial.editorialDate && initial.editorialDate > parisToday ? initial.editorialDate : parisToday}
                disabled={enCorbeille || saving} invalid={Boolean(erreurs['art-date-editoriale'])}
                describedBy={`art-date-editoriale-hint${erreurs['art-date-editoriale'] ? ' art-date-editoriale-err' : ''}`}
                onChange={event => setEditorialDate(event.target.value || null)} />
            </Field>
            {editorialDate && <Button variant="fantome" size="petit" className="mt-2" disabled={enCorbeille || saving}
              onClick={() => setEditorialDate(null)}>Retirer la date personnalisée</Button>}
            {existant?.publicSnapshot && existant.publicEditorialDate && <p className="mt-2 text-sm text-mist">
              Date publique actuelle {formatArticleDate(existant.publicEditorialDate)}
            </p>}
            <p className="mt-2 text-sm text-mist">
              Date retenue {editorialDate ? formatArticleDate(editorialDate + 'T12:00:00Z')
                : existant ? formatArticleDate(existant.createdAt) : 'à la création du brouillon'}
            </p>
          </section>
            <section className="carte p-4 sm:p-6">
              <h2 className="text-xl text-forest">Statut</h2>
              <p className="mt-3">{statutBadge}</p>
              {existant?.statut === 'programme' ? (
                <div className="mt-3 flex flex-col gap-3">
                  <p className="text-[0.9375rem] text-mist">
                    Publication automatique le {formatDateTime(existant.programmeAt)}. Le contenu
                    peut être modifié sans changer cette date ; la modification de la
                    programmation est une action distincte ci-dessous.
                  </p>
                  <Field
                    label="Modifier la date de publication prévue"
                    htmlFor="art-prog-reprog"
                    error={erreurs[dateId]}
                  >
                    <Input
                      id="art-prog-reprog"
                      type="datetime-local"
                      value={dateProgrammation}
                      invalid={Boolean(erreurs[dateId])}
                      describedBy={erreurs[dateId] ? `${dateId}-err` : undefined}
                      onChange={(e) => setDateProgrammation(e.target.value)}
                    />
                  </Field>
                  <Button
                    variant="ocre"
                    disabled={actionsBloquees}
                    onClick={() => programmer(false)}
                  >
                    <CalendarClock aria-hidden="true" className="h-5 w-5" />
                    Enregistrer la nouvelle programmation
                  </Button>
                  <Button
                    variant="secondaire"
                    disabled={actionsBloquees}
                    onClick={() => effectuer(async () => {
                      const cancelled = await articleAction(existant.id, 'cancel-schedule', { expectedRevision: revision })
                      if (cancelled) setRevision(cancelled.revision)
                      toast("Programmation annulée : l'article est de nouveau un brouillon.", 'info')
                    })}
                  >
                    Annuler la programmation (repasser en brouillon)
                  </Button>
                </div>
              ) : null}
              {existant?.statut === 'brouillon' && !enCorbeille ? (
                <div className="mt-4">
                  <Field
                    label="Programmer la publication"
                    htmlFor="art-prog"
                    hint="Date et heure futures : l'article sera publié automatiquement."
                    error={erreurs[dateId]}
                  >
                    <div className="flex flex-col gap-3">
                      <Input
                        id="art-prog"
                        type="datetime-local"
                        value={dateProgrammation}
                        invalid={Boolean(erreurs[dateId])}
                        describedBy={`${dateId}-hint${erreurs[dateId] ? ` ${dateId}-err` : ''}`}
                        onChange={(e) => setDateProgrammation(e.target.value)}
                      />
                      <Button
                        variant="ocre"
                        disabled={actionsBloquees}
                        onClick={() => programmer(true)}
                      >
                        <CalendarClock aria-hidden="true" className="h-5 w-5" />
                        Programmer la publication
                      </Button>
                    </div>
                  </Field>
                </div>
              ) : null}
            </section>

            <section className="carte p-4 sm:p-6">
              <h2 className="text-xl text-forest">Catégories</h2>
              {!db.categories.length && (
                <p className="mt-3 text-mist">Aucune catégorie créée. <Link className="underline" to="/admin/categories">Gérer les catégories et tags</Link>.</p>
              )}
              <fieldset className="mt-3 flex flex-col gap-2">
                <legend className="sr-only">Catégories de l'article</legend>
                {db.categories.map((c) => (
                  <div key={c.id} className="flex min-w-0 items-center justify-between gap-2 rounded-xl bg-sand p-3">
                  <label className="flex min-w-0 flex-1 items-center gap-2 font-bold">
                    <input
                      type="checkbox"
                      checked={categorieIds.includes(c.id)}
                      onChange={(e) =>
                        setCategorieIds((ids) =>
                          e.target.checked ? [...ids, c.id] : ids.filter((x) => x !== c.id),
                        )
                      }
                      className="h-5 w-5 shrink-0 accent-forest"
                    />
                    <CategoryVisualMark visual={c.visual} />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{c.nom}</span>
                  </label>
                  <button type="button" className="grid size-11 shrink-0 place-items-center rounded-lg text-forest hover:bg-leaf-pale"
                    aria-label={`Modifier la catégorie ${c.nom}`} disabled={actionsBloquees || enCorbeille} onClick={event => {
                      categoryTrigger.current = event.currentTarget
                      setEditingCategory(c)
                    }}><Pencil aria-hidden="true" className="size-5" /></button>
                  </div>
                ))}
              </fieldset>
              <QuickClassification kind="categories" onCreated={id => setCategorieIds(ids => [...ids, id])} />
            </section>

            <section className="carte p-4 sm:p-6">
              <h2 className="text-xl text-forest">Tags</h2>
              {!db.tags.length && (
                <p className="mt-3 text-mist">Aucun tag créé. <Link className="underline" to="/admin/categories">Gérer les catégories et tags</Link>.</p>
              )}
              <fieldset className="mt-3 flex flex-wrap gap-2">
                <legend className="sr-only">Tags de l'article</legend>
                {db.tags.map((t) => {
                  const actif = tagIds.includes(t.id)
                  return (
                    <button
                      key={t.id}
                      type="button"
                      aria-pressed={actif}
                      onClick={() =>
                        setTagIds((ids) => {
                          if (actif) return ids.filter((x) => x !== t.id)
                          return [...ids, t.id]
                        })
                      }
                      className={`inline-flex min-h-[44px] items-center rounded-full px-4 font-bold ${
                        actif ? 'bg-forest text-white' : 'border border-line bg-white text-forest hover:bg-leaf-pale'
                      }`}
                    >
                      #{t.nom}
                    </button>
                  )
                })}
              </fieldset>
              <QuickClassification kind="tags" onCreated={id => setTagIds(ids => [...ids, id])} />
            </section>

            <section className="carte p-4 sm:p-6">
              <Field label="Nom affiché comme auteur" htmlFor="art-auteur">
                <Select id="art-auteur" value={authorNameFormat} onChange={event => setAuthorNameFormat(event.target.value as PublicNameFormat)}>
                  <option value="FULL">{authorOptions.FULL}</option>
                  <option value="INITIAL">{authorOptions.INITIAL}</option>
                  {user?.role === 'administrateur' && <option value="ADMIN">Admin</option>}
                </Select>
              </Field>
              <p className="mt-2 text-sm text-mist">Aperçu public · {authorOptions[authorNameFormat]}</p>
            </section>

            <section className="carte p-4 sm:p-6">
              <h2 className="text-xl text-forest">À la une</h2>
              <div className="mt-3">
                <p className="mb-2 text-[0.9375rem] text-mist">
                  {existant?.positionCarrousel != null
                    ? `Article sélectionné à la une, position ${existant.positionCarrousel}.`
                    : 'La une se règle depuis la liste des articles.'}
                </p>
                <Link to={`${origin}${origin.includes('?') ? '&' : '?'}carrousel=1`} className={buttonClasses('secondaire', 'petit')}>
                  Gérer la une
                </Link>
              </div>
            </section>

            {existant && !enCorbeille ? (
              <section className="carte p-4 sm:p-6">
                <h2 className="text-xl text-forest">Informations</h2>
                <dl className="mt-3 flex flex-col gap-2 text-[0.9375rem]">
                  <div className="flex justify-between gap-3 rounded-lg bg-sand p-2">
                    <dt className="font-bold">Créé le</dt>
                    <dd>{formatDateTime(existant.createdAt)}</dd>
                  </div>
                  <div className="flex justify-between gap-3 rounded-lg bg-sand p-2">
                    <dt className="font-bold">Dernière modification</dt>
                    <dd>{formatDateTime(existant.updatedAt)}</dd>
                  </div>
                  {existant.publishedAt ? (
                    <div className="flex justify-between gap-3 rounded-lg bg-sand p-2">
                      <dt className="font-bold">Publié le</dt>
                      <dd>{formatArticleDate(existant.publishedAt)}</dd>
                    </div>
                  ) : null}
                  <div className="flex justify-between gap-3 rounded-lg bg-sand p-2">
                    <dt className="font-bold">Slug</dt>
                    <dd className="break-all">/{existant.slug}</dd>
                  </div>
                </dl>
              </section>
            ) : null}
          </aside>
        </div>
      </div>

      {editingCategory && <CategoryEditDialog category={editingCategory} onClose={() => {
        setEditingCategory(undefined)
        requestAnimationFrame(() => categoryTrigger.current?.focus({ preventScroll: true }))
      }} />}
      <MediaPicker
        open={pickerCouverture}
        onClose={() => setPickerCouverture(false)}
        titre="Choisir une image ou un PDF pour la couverture"
        type="VISUAL"
        selectionActive={cover?.sourcePdfId ?? coverMediaId}
        onChoose={(m) => setCoverMediaId(m.id)}
      />

      <ConfirmDialog
        open={quitterVersPublic}
        onClose={() => setQuitterVersPublic(false)}
        onConfirm={() => {
          setQuitterVersPublic(false)
          // Le démontage de l'éditeur met la récupération du lot 9B en pause : elle sera proposée au retour.
          if (publicPath) navigate(publicPath)
        }}
        title="Quitter l’éditeur sans enregistrer ?"
        confirmLabel="Voir l’article publié"
        cancelLabel="Rester dans l’éditeur"
        destructive={tooLarge}
      >
        <p>Vos modifications ne sont ni enregistrées ni publiées. La version en ligne reste inchangée.</p>
        {tooLarge
          ? <p className="mt-2 font-bold">Cette rédaction est trop volumineuse pour la récupération temporaire : les dernières modifications seront perdues. Enregistrez d’abord la version.</p>
          : <p className="mt-2">Elles restent conservées temporairement sur cet appareil et vous seront proposées en revenant dans l’éditeur de cet article.</p>}
      </ConfirmDialog>

      <ConfirmDialog
        open={corbeilleConfirme}
        onClose={() => setCorbeilleConfirme(false)}
        onConfirm={() => effectuer(async () => {
          if (existant) {
            await articleAction(existant.id, 'trash', { confirmed: true, expectedRevision: revision })
            discardRecovery(owner, articleKey)
            toast('Article placé dans la corbeille : il n\'est plus visible publiquement.', 'info')
            navigate(origin === '/admin/articles' ? '/admin/articles?onglet=corbeille' : origin)
          }
          setCorbeilleConfirme(false)
        })}
        title="Mettre cet article à la corbeille ?"
        confirmLabel="Mettre à la corbeille"
      >
        <p>
          L'article ne sera plus visible publiquement et n'apparaîtra plus dans les recherches. Ses
          données et ses commentaires seront conservés. Les articles restent dans la corbeille
          indéfiniment jusqu'à une suppression définitive explicite.
        </p>
      </ConfirmDialog>
    </>
  )
}

/** Prévisualisation d'un article (§18 : système de prévisualisation avant publication) */
export function ArticlePreview() {
  useDb()
  const { id } = useParams()
  const { article, status, error, refresh } = useAdminArticle(id)
  const origin = useArticleListOrigin()

  if (status === 'checking') return <p className="mx-auto max-w-3xl px-4 py-16" role="status">Recherche de l’article…</p>
  if (status === 'error') return <ArticleLoadError error={error} retry={refresh} />
  if (!article) return <ArticleIntrouvable />

  const blocks = article.blocks
  const cover = getMedia(article.coverMediaId ?? firstArticleImage(blocks) ?? db.defaultArticleCoverId)

  return (
    <div>
      <div className="border-b border-ocre bg-ocre-pale px-4 py-4">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
          <p className="font-bold">
            Prévisualisation — {article.statut === 'publie' && article.publicSnapshot
              ? 'nouvelle version en préparation'
              : article.statut === 'programme'
                ? 'article programmé'
                : article.statut === 'corbeille'
                  ? 'article dans la corbeille'
                  : 'brouillon'}
            {' '}
            <span className="font-normal">(non visible par le public)</span>
          </p>
          <div className="flex flex-wrap gap-3">
            <Link to={origin} className={buttonClasses('blanc', 'petit')}>
              <ArrowLeft aria-hidden="true" className="h-4 w-4" />
              Retour à la liste
            </Link>
            <Link to={`/admin/articles/${article.id}`} state={{ from: origin }} className={buttonClasses('secondaire', 'petit')}>
              <FileText aria-hidden="true" className="h-4 w-4" />
              Retour à l'éditeur
            </Link>
          </div>
        </div>
      </div>
      <div className="mx-auto max-w-4xl px-4 py-10">
        <div className="flex flex-wrap items-center gap-3">
          <ArticleStatutBadge statut={article.statut} />
          <span className="text-[0.9375rem] text-mist">
            Auteur : {articleAuthorLabel(article)}
          </span>
        </div>
        <h1 className="mt-4 text-forest">{article.titre}</h1>
        <p className="mt-2 text-sm text-mist"><time dateTime={articleDate(article)}>{formatArticleDate(articleDate(article))}</time></p>
        {cover ? (
          <ContentImage
            src={mediaUrl(cover.file)}
            alt={cover.alt}
            className={`mt-6 aspect-[16/8] w-full rounded-2xl border border-line ${cover.fromPdf ? 'bg-sand object-contain' : 'object-cover'}`}
          />
        ) : <NeutralArticleVisual className="mt-6 h-24 w-full rounded-2xl border border-line sm:h-32" />}
        <div className="mt-8 rounded-2xl border border-line bg-white p-6 md:p-10">
          <div className="block-content">
            {blocks.length === 0 ? (
              <p className="text-mist">Aucun bloc de contenu : ajoutez du contenu dans l'éditeur.</p>
            ) : (
              blocks.map((b) => <BlockView key={b.id} block={b}
                articleId={['pdf', 'image', 'carrousel'].includes(b.type) ? article.id : undefined} adminPreview />)
            )}
          </div>
        </div>
        {article.trail && <TrailDetails trail={article.trail} />}
      </div>
    </div>
  )
}
