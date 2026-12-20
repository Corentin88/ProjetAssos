// ============================================================
// Types partagés du frontend ProjetAssos (vocabulaire français de l’interface).
// Les conversions depuis les réponses de l’API (champs anglais) se font dans src/lib/.
// ============================================================

import type { BlockFormatting } from './lib/richText'

/** Rôles définis par le cahier des charges (§11) */
export type Role = 'utilisateur' | 'administrateur'

/** Statuts d'un compte (§10) */
export type UserStatus = 'actif' | 'suspendu'

/** Méthodes d'authentification (§5 : mot de passe, compte Google, ou les deux) */
export type AuthMethod = 'motdepasse' | 'google'
export type PublicNameFormat = 'FULL' | 'INITIAL' | 'ADMIN'
/**
 * Signature d'une version d'article : formats de nom du rédacteur, ou nom de l'association.
 * Distincte de PublicNameFormat : un profil ou un commentaire ne peut jamais porter l'identité de l'association.
 */
export type ArticleSignature = PublicNameFormat | 'ASSOCIATION'

export type ApiAvatar =
  | { kind: 'DEFAULT' }
  | { kind: 'PRESET'; preset: number }
  | { kind: 'PERSONAL' | 'GOOGLE'; url: string }

export interface Avatar {
  /** defaut : avatar du site ; initiales : avatar prédéfini coloré ;
   *  image : image personnelle (média) ; google : photo Google */
  type: 'defaut' | 'initiales' | 'image' | 'google'
  colorIndex?: number
  mediaId?: string
  url?: string
}

export interface User {
  id: string
  prenom: string
  nom: string
  email: string
  role: Role
  statut: UserStatus
  avatar: Avatar
  hasPersonalAvatar?: boolean
  googleAvatar?: string
  authMethods: AuthMethod[]
  publicNameFormat?: PublicNameFormat
  createdAt: string
  lastActivityAt: string
  /** Nouvelle adresse en attente de validation (§8) */
  pendingEmail?: string
}

export type CategoryVisual = { icon: string; mediaId?: never } | { mediaId: string; icon?: never }
export type CategoryNavigationGroup = 'SECTIONS' | 'ARCHIVES' | 'INDEPENDENT'

export interface Category {
  id: string
  nom: string
  slug: string
  navigationGroup: CategoryNavigationGroup
  displayOrder: number
  articleCount?: number
  mediaCount?: number
  visual?: CategoryVisual | null
  defaultCoverMediaId?: string | null
}

export interface Tag {
  id: string
  nom: string
  slug: string
  articleCount?: number
  mediaCount?: number
}

/** Blocs de l'éditeur d'article (§18) */
export type BlockType =
  | 'titre'
  | 'sous-titre'
  | 'paragraphe'
  | 'image'
  | 'carrousel'
  | 'pdf'
  | 'document'
  | 'video'
  | 'liste'
  | 'lien'
  | 'citation'
  | 'randonnee'
  | 'localisation'

export type VisualPdfOptions = { viewPdf?: boolean; downloadPdf?: boolean }
export type BlockImage = VisualPdfOptions & { mediaId: string; alt: string; caption?: string; decorative?: boolean }
export type ArticleDocument = {
  mediaId: string
  title?: string
  description?: string
  name: string
  extension: string
  sizeBytes: number
  blocked?: boolean
}
export type DocumentBlockConfig = { title?: string; description?: string; items: ArticleDocument[] }

export interface Block extends VisualPdfOptions {
  id: string
  type: BlockType
  format?: BlockFormatting
  /** texte du bloc (titre, sous-titre, paragraphe, citation, libellé du lien) */
  text?: string
  /** URL YouTube (vidéo), URL du lien, ou média de la médiathèque (image) */
  url?: string
  mediaId?: string
  /** texte alternatif obligatoire pour les images */
  alt?: string
  decorative?: boolean
  slides?: BlockImage[]
  pdf?: { display: boolean; download: boolean; description?: string; presentation?: 'integrated' | 'link' }
  document?: DocumentBlockConfig
  items?: string[]
  trail?: TrailBlockFields
  visibility?: TrailVisibility
  mapSettings?: TrailMapSettings
  mapPreview?: Trail['mapPreview'] | null
  gpxAvailable?: boolean
  elevationSource?: ElevationSource
  location?: LocationBlockFields
}

export type ArticleStatus = 'brouillon' | 'programme' | 'publie' | 'corbeille'

export interface Article {
  revision?: string
  alreadyCreated?: boolean
  id: string
  slug: string
  titre: string
  statut: ArticleStatus
  auteurId: string
  auteurLabel?: string
  authorNameFormat?: ArticleSignature
  authorNameOptions?: Record<ArticleSignature, string>
  createdAt: string
  /** Date de publication effective (§17) */
  publishedAt: string | null
  editorialDate?: string | null
  publicEditorialDate?: string | null
  /** Date de publication programmée (§20) */
  programmeAt: string | null
  /** Date de dernière modification (§17, §18) */
  updatedAt: string
  coverMediaId: string | null
  categorieIds: string[]
  tagIds: string[]
  /** Version de travail. Pour un article publié avec modifications en cours :
   *  contient le brouillon de la nouvelle version. */
  blocks: Block[]
  /** Copie de la version actuellement visible publiquement (§20).
   *  Non nul uniquement si des modifications sont en préparation. */
  publicSnapshot: Block[] | null
  /** Carrousel de la page d'accueil (§26 — fonctionnement à préciser) */
  misEnAvant: boolean
  positionCarrousel?: number | null
  trail?: Trail | null
  commentsEnabled?: boolean
  viewCount?: number
}

export type ArticleSuggestion = Pick<Article, 'id' | 'slug' | 'titre' | 'coverMediaId' | 'categorieIds'> & {
  publishedAt: string
  firstImageMediaId: string | null
}

export interface TrailFields {
  name: string
  description: string
  distance: number
  elevationGain: number
  elevationLoss: number
  duration: number
  difficulty: 'EASY' | 'MEDIUM' | 'HARD'
}

export interface Trail extends TrailFields {
  mapPreview: TrailMapPreview
  gpxMediaId?: string
}

export interface TrailMeasurements {
  name: string
  distance: number | null
  durationSeconds: number | null
  departureAt: string | null
  arrivalAt: string | null
  elevationGain: number | null
  elevationLoss: number | null
  elevationMin: number | null
  elevationMax: number | null
}

export interface TrailBlockFields extends TrailMeasurements {
  description: string
  difficulty: TrailFields['difficulty'] | null
}

export type TrailVisibility = Record<
  'distance' | 'duration' | 'difficulty' | 'description' | 'departure' | 'arrival'
  | 'elevationGain' | 'elevationLoss' | 'elevationMin' | 'elevationMax' | 'map' | 'download',
  boolean
>

export type TrailMapSettings = {
  slopes: boolean
  profile: boolean
  initialMode: 'classic' | 'slopes'
}

export type TrailSample = {
  coordinates: [number, number]
  distanceKm: number | null
  elevation: number | null
  time: string | null
  slope: 'up' | 'down' | 'flat' | null
  elevationBreak: boolean
}

export type TrailMapPreview = {
  segments: [number, number][][]
  samples?: TrailSample[][]
}

export type ElevationSource = 'gpx' | 'ign' | 'mixed' | null
export type GpxPreview = TrailMapPreview & {
  details: TrailMeasurements
  elevationSource: ElevationSource
  enrichment: 'complete' | 'pending' | 'partial' | 'failed'
  enrichedAvailable: boolean
  /** Informations du fichier d'origine absentes de la carte, signalées avant publication. */
  fileMetadata?: GpxFileMetadata
}

export type GpxFileMetadata = {
  times: boolean
  author: boolean
  creator: string
  waypoints: number
  notes: boolean
  extensions: boolean
}

export interface LocationBlockFields {
  title: string
  address: string
  description: string
  latitude: number | null
  longitude: number | null
}

export interface CommentEditHistory {
  contenu: string
  at: string
}

export interface CommentModeration {
  motif: string
  precision?: string
  at: string
  adminId: string | null
  adminLabel?: string
  /** Contenu supprimé, conservé 6 mois côté administration (§31) */
  contenuSupprime: string
}

export interface Comment {
  id: string
  articleId: string
  articleTitre?: string
  articleSlug?: string
  /** null → l'utilisateur a supprimé son compte (§12) */
  auteurId: string | null
  /** « Utilisateur supprimé » ou nom conservé après suspension (§10, §12) */
  auteurLabel: string
  auteurAvatar?: ApiAvatar
  isOwn?: boolean
  contenu: string
  createdAt: string
  updatedAt: string | null
  /** Un seul niveau de réponse (§28) */
  parentId: string | null
  /** Supprimé par son auteur (§30) */
  deletedByAuthor: boolean
  deletedByAdmin?: boolean
  /** Supprimé par un administrateur avec motif (§31) */
  moderation: CommentModeration | null
  /** Historique des modifications, accessible aux administrateurs (§29) */
  history: CommentEditHistory[]
}

export interface Media {
  fromPdf?: boolean
  sourcePdfId?: string
  id: string
  file: string
  nom: string
  tailleKo: number
  format: 'JPG' | 'PNG' | 'WebP'
  /** WebP animé (GIF ou WebP animé importé). */
  animated?: boolean
  alt: string
  decorative?: boolean
  largeur: number
  hauteur: number
  createdAt: string
}

interface LibraryItemFields {
  id: string
  nom: string
  createdAt: string
  tailleKo: number
  folderId: string | null
}

export type LibraryImage = Media & LibraryItemFields & { type: 'IMAGE'; thumbnail: string }
export type LibraryPdf = LibraryItemFields & { type: 'PDF'; originalName: string }
export type LibraryGpx = LibraryItemFields & { type: 'GPX'; preview?: GpxPreview }
export type DocumentPreviewStatus = 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED'
export type LibraryDocument = LibraryItemFields & {
  type: 'DOCUMENT'; originalName: string; extension: string; sizeBytes: number; previewStatus: DocumentPreviewStatus; blocked: boolean
}
export type LibraryItem = LibraryImage | LibraryPdf | LibraryGpx | LibraryDocument
export type LibraryDetails = LibraryItem & {
  categorieIds: string[]
  tagIds: string[]
  usage: { articles: MediaArticleUsage[]; avatars: number; association: boolean; homeBanner?: boolean; defaultArticleCover?: boolean; trails: number; categoryVisuals?: string[]; categoryDefaultCovers?: string[] }
}

/** Article utilisant un média : une entrée par article, quels que soient le nombre de blocs et de versions. */
export interface MediaArticleUsage {
  id: string
  titre: string
  statut: 'brouillon' | 'programme' | 'publie' | 'corbeille'
  versions: ('travail' | 'publiee')[]
  /** L'article a une version de travail en plus de sa version publiée. */
  brouillonEnCours: boolean
}

/** Aperçu d'un remplacement global par une image existante (GET /media/:id/replacement). */
export interface MediaReplacementPlan {
  replaceable: {
    articles: { id: string; titre: string; statut: MediaArticleUsage['statut']; versions: MediaArticleUsage['versions']; references: number }[]
    association: number
    categoryVisuals: string[]
    categoryDefaultCovers: string[]
    homeBanner: number
    defaultArticleCover: boolean
  }
  protected: { trashedArticles: { id: string; titre: string }[]; avatars: number; homeBannerDuplicate: boolean }
  replaceableCount: number
  protectedCount: number
}

export interface MediaFolder {
  id: string
  name: string
  parentId: string | null
}

export interface ContactMessage {
  id: string
  prenom: string
  nom: string
  email: string
  sujet: string
  message: string
  at: string
  lu: boolean
  repliedAt: string | null
  replies?: ContactReply[]
}

export interface ContactReply {
  id: string
  smtpMessageId: string
  status: 'PENDING' | 'SENT' | 'FAILED' | 'UNCERTAIN'
  createdAt: string
  updatedAt: string
}

export type NotificationType = 'interaction' | 'compte' | 'moderation'

export interface UserNotification {
  id: string
  userId: string
  type: NotificationType
  titre: string
  texte: string
  at: string
  lue: boolean
  /** Lien interne éventuel (article, commentaire) */
  link?: string
}

export interface Coordonnees {
  adresse: string
  codePostal: string
  ville: string
  telephone: string
  email: string
  latitude: string
  longitude: string
  horaires: string
  facebook: string
  instagram: string
  youtube: string
}

export interface AssociationPage {
  blocks: Block[]
  coordonnees: Coordonnees
  updatedAt: string | null
}
