import type { ContentObject, HeadersObject, ReferenceObject, SchemaObject } from '@nestjs/swagger';
import { pagedSchema, ref } from './openapi.schemas.js';

/**
 * Contenu rédigé de chaque opération, indexé par identifiant d'opération `Contrôleur_méthode`.
 *
 * Ne figurent ici que les informations que le code ne porte pas lui-même : objet de la route, contenu
 * de la réponse, erreurs métier et précisions sur les paramètres. Les accès, la protection CSRF, les
 * quotas et les refus de validation sont ajoutés automatiquement à partir des gardes et des pipes
 * (openapi.document.ts). Les tests vérifient que chaque route déclarée a son entrée, et inversement.
 */

export const tags = [
  { name: 'Authentification', description: 'Inscription, connexion, jetons, mots de passe, adresse électronique et Google.' },
  { name: 'Sessions', description: 'Sessions ouvertes du compte connecté, échéances et activité.' },
  { name: 'Profils', description: 'Profil du compte connecté, avatar et profils publics.' },
  { name: 'Comptes', description: 'Administration des comptes : invitations, rôles, statuts, suppressions.' },
  { name: 'Contenu public', description: 'Données communes, accueil, liste et recherche, articles publiés, suggestions et images publiques.' },
  { name: 'Articles', description: 'Rédaction, publication et carrousel des articles (administration).' },
  { name: 'Catégories et étiquettes', description: 'Classification des articles (administration).' },
  { name: 'Commentaires', description: 'Commentaires des articles et modération.' },
  { name: 'Notifications', description: 'Notifications du compte connecté (conservées un an).' },
  { name: 'Médiathèque', description: 'Images, dossiers et métadonnées des médias (administration).' },
  { name: 'PDF', description: 'Documents PDF : import, aperçus, consultation et téléchargement.' },
  { name: 'Documents', description: 'Documents bureautiques et textes : import, conversion, aperçus et téléchargement.' },
  { name: 'Parcours GPX', description: 'Traces GPX, cartes, altitudes et recherche d’adresse.' },
  { name: 'Association', description: 'Fiche de l’association.' },
  { name: 'Contact', description: 'Formulaire de contact et messagerie de l’administration.' },
  { name: 'Bandeau d’accueil', description: 'Bandeau d’information de la page d’accueil.' },
  { name: 'Textes des pages', description: 'Textes de présentation administrables des pages publiques.' },
  { name: 'Newsletter', description: 'Abonnement par e-mail (double opt-in), webhooks Resend et suivi des campagnes.' },
  { name: 'Décorations', description: 'Décorations événementielles programmées.' },
  { name: 'Tableau de bord et journal', description: 'Synthèse de l’administration et journal d’activité.' },
  { name: 'Statistiques', description: 'Mesure d’audience anonyme et rapports de fréquentation.' },
  { name: 'Supervision', description: 'Points de contrôle techniques.' },
] as const;

type TagName = (typeof tags)[number]['name'];

export interface RouteDoc {
  tag: TagName;
  summary: string;
  description?: string;
  /** Réponse de succès ; son code est celui déclaré par la route (@HttpCode), sauf `status`. */
  ok?: { status?: string; description?: string; schema?: SchemaObject | ReferenceObject; content?: ContentObject; headers?: HeadersObject };
  /** Redirections réellement émises (code → description). */
  redirects?: Record<string, string>;
  /** Erreurs métier propres à la route (code → description), en plus des refus génériques. */
  errors?: Record<string, string>;
  params?: Record<string, { description?: string; required?: boolean; schema?: SchemaObject }>;
  /** Import multipart : nom du champ fichier. Les autres champs viennent du DTO de la route. */
  upload?: { field: string; description: string };
  security?: 'optionalBearer' | 'refreshCookie' | 'bearerAndRefresh';
  /** `false` : aucun corps attendu (DTO de confirmation non utilisé par la route). */
  body?: false;
}

const binary = (type: string, description: string): RouteDoc['ok'] => ({
  description,
  content: { [type]: { schema: { type: 'string', format: 'binary' } } },
});
const json = (description: string, schema: SchemaObject | ReferenceObject = { type: 'object' }): RouteDoc['ok'] => ({
  description,
  schema,
});
const list = (description: string, item: SchemaObject | ReferenceObject = { type: 'object' }) =>
  json(description, { type: 'array', items: item });

const setRefreshCookie: HeadersObject = {
  'Set-Cookie': {
    description:
      'Cookie HttpOnly `projetassos_refresh` (chemin /api/v1/auth, SameSite=Lax) : cookie de session, ' +
      'ou cookie daté de l’échéance de la session avec « Rester connecté ».',
    schema: { type: 'string' },
  },
};
const tokens = (description: string): RouteDoc['ok'] => ({ ...json(description, ref('AccessToken')), headers: setRefreshCookie });

type ParamDoc = NonNullable<RouteDoc['params']>[string];
const uuidOf = (what: string): ParamDoc => ({ description: `Identifiant ${what}.` });
const editablePage: ParamDoc = {
  description: 'Page publique concernée.',
  schema: { type: 'string', enum: ['HOME', 'NEWS', 'ASSOCIATION', 'CONTACT'] },
};
const pdfMode: ParamDoc = {
  description:
    '`view` (consultation) ou `download` (téléchargement) renvoient le PDF ; `info` renvoie le nombre de pages ; ' +
    '`page` et `hd` renvoient une page en WebP sans perte (paramètre `page` obligatoire). Toute autre valeur : 404.',
  schema: { type: 'string', enum: ['view', 'download', 'info', 'page', 'hd'] },
};
const documentMode: ParamDoc = {
  description:
    '`status` : état de la conversion ; `file` : fichier d’origine ; `info` : nombre de pages de l’aperçu ; ' +
    '`page` ou `hd` : page de l’aperçu en PNG (paramètre `page`) ; `text` : contenu d’un fichier texte ou CSV, ' +
    'par page. Toute autre valeur : 404.',
  schema: { type: 'string', enum: ['status', 'file', 'info', 'page', 'hd', 'text'] },
};
const pdfContent: ContentObject = {
  'application/pdf': { schema: { type: 'string', format: 'binary' } },
  'image/webp': { schema: { type: 'string', format: 'binary' } },
  'application/json': { schema: { type: 'object', properties: { pages: { type: 'integer' } } } },
};
const documentContent: ContentObject = {
  'application/octet-stream': { schema: { type: 'string', format: 'binary' }, },
  'image/png': { schema: { type: 'string', format: 'binary' } },
  'application/json': { schema: { type: 'object', description: 'État de conversion, nombre de pages ou page de texte.' } },
};
const folderId = {
  description: 'Dossier de destination dans la médiathèque ; à la racine si absent.',
  required: false,
} as const;
const journalActor: ParamDoc = {
  description: 'Auteur des actions, ou `none` pour les actions sans auteur.',
  required: false,
  schema: { anyOf: [{ type: 'string', format: 'uuid' }, { type: 'string', enum: ['none'] }] },
};
/** Réponses publiques découpées : revalidation systématique et réponse 304 si rien n'a changé. */
const publicRevalidation =
  'Seul le contenu publié est renvoyé. Réponse `Cache-Control: no-cache` avec un ETag : le navigateur ' +
  'revalide chaque lecture et reçoit 304 sans corps si le contenu n’a pas changé.';
const publicCacheHeaders = {
  ETag: { description: 'Empreinte de la réponse, à renvoyer dans If-None-Match.', schema: { type: 'string' } },
  'Cache-Control': { description: '`no-cache` : réponse réutilisable après revalidation.', schema: { type: 'string' } },
} as const;
const etag = {
  ETag: { description: 'Empreinte du fichier, à renvoyer dans If-None-Match.', schema: { type: 'string' } },
} as const;

export const routeDocs: Record<string, RouteDoc> = {
  // ─── Supervision ────────────────────────────────────────────────────────────
  AppController_getHello: {
    tag: 'Supervision',
    summary: 'Racine du serveur',
    description: 'Réponse fixe hors du préfixe /api/v1, utile pour vérifier que le serveur répond.',
    ok: { description: 'Texte fixe.', content: { 'text/html': { schema: { type: 'string', example: 'Hello World!' } } } },
  },
  HealthController_health: {
    tag: 'Supervision',
    summary: 'État de santé de l’API',
    description: 'Vérifie que l’API répond et que la base PostgreSQL est joignable.',
    ok: json('API et base de données disponibles.', ref('Health')),
    errors: { 503: 'Base de données injoignable.' },
  },

  // ─── Authentification ───────────────────────────────────────────────────────
  AuthController_register: {
    tag: 'Authentification',
    summary: 'Créer un compte et ouvrir une session',
    ok: tokens('Compte créé ; jeton d’accès renvoyé et cookie de renouvellement déposé.'),
    errors: { 409: 'Adresse électronique déjà utilisée.' },
  },
  AuthController_login: {
    tag: 'Authentification',
    summary: 'Se connecter par adresse et mot de passe',
    description: '`rememberMe` ouvre une session persistante (« Rester connecté »).',
    ok: tokens('Connexion réussie ; jeton d’accès renvoyé et cookie de renouvellement déposé.'),
    errors: { 401: 'Identifiants invalides, compte suspendu ou mot de passe non encore défini.' },
  },
  AuthController_refresh: {
    tag: 'Authentification',
    summary: 'Renouveler le jeton d’accès',
    description:
      'Échange le cookie de renouvellement contre un nouveau jeton d’accès et un nouveau cookie (rotation). ' +
      'Un jeton déjà consommé révoque toute la session (détection de vol). En cas de 401, le cookie est effacé.',
    security: 'refreshCookie',
    ok: tokens('Jeton d’accès et cookie de renouvellement remplacés.'),
    errors: { 401: 'Cookie absent, invalide, expiré, déjà consommé ou session révoquée.' },
  },
  AuthController_activity: {
    tag: 'Sessions',
    summary: 'Signaler une activité réelle',
    description: 'Repousse l’échéance d’inactivité de la session (au plus une écriture par intervalle d’activité).',
  },
  AuthController_timing: {
    tag: 'Sessions',
    summary: 'Échéances de la session courante',
    ok: json('Échéances absolue et d’inactivité de la session.', ref('SessionTiming')),
  },
  AuthController_list: {
    tag: 'Sessions',
    summary: 'Lister les sessions ouvertes du compte',
    ok: list('Sessions actives, de la plus récente à la plus ancienne.', ref('SessionSummary')),
  },
  AuthController_revokeOthers: {
    tag: 'Sessions',
    summary: 'Fermer toutes les autres sessions',
  },
  AuthController_revoke: {
    tag: 'Sessions',
    summary: 'Fermer une session du compte',
    description: 'Fermer la session courante efface aussi le cookie de renouvellement.',
    params: { id: uuidOf('de la session') },
  },
  AuthController_logout: {
    tag: 'Authentification',
    summary: 'Se déconnecter',
    description: 'Révoque la session du jeton d’accès et efface le cookie de renouvellement.',
    security: 'bearerAndRefresh',
  },
  AuthController_logoutAll: {
    tag: 'Authentification',
    summary: 'Se déconnecter de tous les appareils',
    description: 'Révoque toutes les sessions du compte et efface le cookie de renouvellement.',
    security: 'bearerAndRefresh',
  },
  AuthController_changePassword: {
    tag: 'Authentification',
    summary: 'Changer son mot de passe',
    description: 'Les sessions sont révoquées et le cookie de renouvellement effacé : il faut se reconnecter.',
    errors: { 401: 'Mot de passe actuel incorrect, ou jeton d’accès invalide.' },
  },
  AuthController_requestReset: {
    tag: 'Authentification',
    summary: 'Demander un lien de réinitialisation du mot de passe',
    description: 'La réponse est identique que l’adresse corresponde ou non à un compte.',
    ok: { description: 'Demande prise en compte ; un courriel est envoyé si un compte correspond.' },
  },
  AuthController_completeReset: {
    tag: 'Authentification',
    summary: 'Définir un nouveau mot de passe avec le lien reçu',
    errors: { 400: 'Jeton invalide, expiré ou déjà utilisé, ou mots de passe non conformes ou différents.' },
  },
  AuthController_requestFirstPassword: {
    tag: 'Authentification',
    summary: 'Demander un lien pour définir un premier mot de passe',
    description: 'Pour un compte créé par Google, sans mot de passe.',
    ok: { description: 'Courriel envoyé.' },
    errors: {
      409: 'Le compte a déjà un mot de passe.',
      429: 'Un lien a été envoyé récemment, ou quota de requêtes dépassé.',
      503: 'Envoi de courriels non configuré.',
    },
  },
  AuthController_completeFirstPassword: {
    tag: 'Authentification',
    summary: 'Définir un premier mot de passe avec le lien reçu',
    errors: { 400: 'Jeton invalide, expiré ou déjà utilisé, ou mots de passe non conformes ou différents.' },
  },
  AuthController_completeInvitation: {
    tag: 'Authentification',
    summary: 'Activer un compte invité',
    description: 'Définit le mot de passe du compte créé par invitation.',
    errors: { 400: 'Jeton invalide, expiré ou déjà utilisé, ou mots de passe non conformes ou différents.' },
  },
  AuthController_requestEmail: {
    tag: 'Authentification',
    summary: 'Demander le changement de son adresse électronique',
    description: 'Un lien de confirmation est envoyé à la nouvelle adresse.',
    ok: { description: 'Demande prise en compte.' },
    errors: { 409: 'Adresse déjà utilisée par un autre compte.' },
  },
  AuthController_confirmEmail: {
    tag: 'Authentification',
    summary: 'Confirmer la nouvelle adresse électronique',
    errors: { 400: 'Jeton invalide, expiré ou déjà utilisé.' },
  },
  AuthController_link: {
    tag: 'Authentification',
    summary: 'Page d’atterrissage d’un lien reçu par courriel',
    description:
      'Page HTML ouverte depuis un courriel : elle transmet le jeton au front sans l’exposer dans l’historique. ' +
      'Non destinée à être appelée depuis Swagger UI.',
    params: {
      kind: {
        description: 'Type de lien.',
        schema: { type: 'string', enum: ['invitation', 'email-change', 'password-reset'] },
      },
    },
    ok: { description: 'Page HTML.', content: { 'text/html': { schema: { type: 'string' } } } },
    errors: { 404: 'Type de lien inconnu.' },
  },
  AuthController_startGoogle: {
    tag: 'Authentification',
    summary: 'Commencer une connexion Google',
    description:
      'Renvoie l’adresse d’autorisation Google et dépose le cookie signé du parcours (`projetassos_google`). ' +
      'La suite du parcours (redirection chez Google puis retour) ne peut pas être jouée depuis Swagger UI.',
    ok: json('Adresse vers laquelle rediriger le navigateur.', ref('GoogleAuthorization')),
    errors: { 503: 'Connexion Google non configurée.' },
  },
  AuthController_linkGoogle: {
    tag: 'Authentification',
    summary: 'Commencer la liaison d’un compte Google',
    description: 'Même parcours que la connexion Google, pour lier Google au compte connecté.',
    ok: json('Adresse vers laquelle rediriger le navigateur.', ref('GoogleAuthorization')),
    errors: { 503: 'Connexion Google non configurée.' },
  },
  AuthController_callback: {
    tag: 'Authentification',
    summary: 'Retour de Google (OAuth)',
    description:
      'Appelée par le navigateur au retour de Google. Pour une navigation HTML, la réponse est une redirection ' +
      'vers le front (succès, annulation, échec, compte déjà lié) ; un client JSON reçoit l’erreur HTTP d’origine. ' +
      'Le cookie de parcours est effacé dans tous les cas. Non testable depuis Swagger UI.',
    params: {
      code: { description: 'Code d’autorisation transmis par Google.', required: false, schema: { type: 'string' } },
      state: { description: 'État signé du parcours.', required: false, schema: { type: 'string' } },
      error: { description: 'Erreur transmise par Google (ex. annulation).', required: false, schema: { type: 'string' } },
    },
    ok: { status: '303', description: 'Redirection vers le front ; en cas de connexion, le cookie de renouvellement est déposé.' },
    errors: {
      400: 'Parcours invalide (client JSON).',
      401: 'Parcours expiré ou refusé par Google (client JSON).',
      409: 'Compte Google déjà lié à un autre compte (client JSON, code GOOGLE_ACCOUNT_ALREADY_LINKED).',
      503: 'Connexion Google non configurée.',
    },
  },
  AuthController_unlinkGoogle: {
    tag: 'Authentification',
    summary: 'Délier le compte Google',
    description: 'Si cette opération ferme des sessions ouvertes par Google, le cookie de renouvellement est effacé.',
    errors: { 409: 'Google est la seule méthode de connexion du compte.' },
  },

  // ─── Profils ────────────────────────────────────────────────────────────────
  ProfilesController_own: {
    tag: 'Profils',
    summary: 'Lire son profil',
    ok: json('Profil du compte connecté.', ref('OwnProfile')),
  },
  ProfilesController_names: {
    tag: 'Profils',
    summary: 'Modifier ses prénom et nom',
    ok: json('Profil mis à jour.', ref('OwnProfile')),
  },
  ProfilesController_avatar: {
    tag: 'Profils',
    summary: 'Choisir son avatar',
    description: '`preset` (0 à 5) est requis pour un avatar prédéfini et refusé sinon.',
    ok: json('Profil mis à jour.', ref('OwnProfile')),
    errors: { 400: 'Choix incohérent, photo personnelle absente ou photo Google indisponible.' },
  },
  ProfilesController_publicName: {
    tag: 'Profils',
    summary: 'Choisir le format de son nom public',
    ok: json('Profil mis à jour.', ref('OwnProfile')),
    errors: { 403: 'Format réservé aux administrateurs, ou origine refusée (protection CSRF).' },
  },
  ProfilesController_upload: {
    tag: 'Profils',
    summary: 'Importer sa photo de profil',
    description: 'Image fixe ; elle est recadrée et convertie en WebP.',
    upload: { field: 'image', description: 'Image (10 Mio maximum).' },
    ok: json('Profil mis à jour.', ref('OwnProfile')),
    errors: {
      415: 'Format d’image non pris en charge.',
      422: 'Image illisible ou hors limites (dimensions, animation).',
      503: 'Trop d’imports d’images en cours ; réessayer dans un instant.',
    },
  },
  ProfilesController_image: {
    tag: 'Profils',
    summary: 'Photo de profil d’un compte',
    params: { id: uuidOf('du compte') },
    ok: binary('image/webp', 'Photo au format WebP.'),
    errors: { 404: 'Aucune photo pour ce compte.' },
  },
  ProfilesController_publicProfile: {
    tag: 'Profils',
    summary: 'Lire le profil public d’un membre',
    params: { id: uuidOf('du compte') },
    ok: json('Profil public.', ref('PublicProfile')),
    errors: { 404: 'Compte introuvable.' },
  },

  // ─── Comptes (administration) ──────────────────────────────────────────────
  UsersController_list: {
    tag: 'Comptes',
    summary: 'Lister les comptes',
    description: 'Recherche libre (`q`), filtres par rôle et statut, pagination.',
    ok: json('Page de comptes.', pagedSchema('accounts', ['tous'])),
  },
  UsersController_detail: {
    tag: 'Comptes',
    summary: 'Détail d’un compte',
    params: { id: uuidOf('du compte') },
    ok: json('Fiche du compte (profil, méthodes de connexion, activité).'),
    errors: { 404: 'Compte introuvable.' },
  },
  UsersController_edit: {
    tag: 'Comptes',
    summary: 'Modifier un compte',
    description: 'Prénom, nom et, facultativement, adresse électronique (confirmée par courriel).',
    params: { id: uuidOf('du compte') },
    ok: json('Résultat de la modification.', ref('EmailChangeResult')),
    errors: { 404: 'Compte introuvable.', 409: 'Adresse déjà utilisée.' },
  },
  UsersController_avatar: {
    tag: 'Comptes',
    summary: 'Supprimer la photo de profil d’un compte',
    params: { id: uuidOf('du compte') },
    errors: { 404: 'Compte introuvable.' },
  },
  UsersController_deleteSelf: {
    tag: 'Comptes',
    summary: 'Supprimer son propre compte',
    description: 'Exige `confirmed: true`.',
    errors: { 409: 'Dernier administrateur actif : suppression impossible.' },
  },
  UsersController_invite: {
    tag: 'Comptes',
    summary: 'Inviter une personne',
    description: 'Crée un compte en attente et envoie le lien d’activation par courriel.',
    ok: json('Compte créé.', ref('Identifier')),
    errors: { 409: 'Adresse déjà utilisée.', 503: 'Envoi de courriels non configuré.' },
  },
  UsersController_resend: {
    tag: 'Comptes',
    summary: 'Renvoyer une invitation',
    params: { id: uuidOf('du compte invité') },
    ok: { description: 'Invitation renvoyée.' },
    errors: {
      404: 'Compte introuvable.',
      409: 'Le compte n’est plus en attente d’activation.',
      429: 'Invitation renvoyée trop récemment, ou quota de requêtes dépassé.',
    },
  },
  UsersController_email: {
    tag: 'Comptes',
    summary: 'Changer l’adresse électronique d’un compte',
    description: 'Un lien de confirmation est envoyé à la nouvelle adresse.',
    params: { id: uuidOf('du compte') },
    ok: { description: 'Demande prise en compte.' },
    errors: { 404: 'Compte introuvable.', 409: 'Adresse déjà utilisée.' },
  },
  UsersController_status: {
    tag: 'Comptes',
    summary: 'Suspendre ou réactiver un compte',
    description: 'La suspension révoque immédiatement les sessions du compte.',
    params: { id: uuidOf('du compte') },
    errors: { 404: 'Compte introuvable.', 409: 'Dernier administrateur actif.' },
  },
  UsersController_role: {
    tag: 'Comptes',
    summary: 'Changer le rôle d’un compte',
    description: '`currentRole` doit correspondre au rôle actuel (protection contre une modification concurrente).',
    params: { id: uuidOf('du compte') },
    errors: { 404: 'Compte introuvable.', 409: 'Rôle modifié entre-temps, ou dernier administrateur actif.' },
  },
  UsersController_delete: {
    tag: 'Comptes',
    summary: 'Supprimer un compte',
    description: 'Exige `confirmed: true`.',
    params: { id: uuidOf('du compte') },
    errors: { 404: 'Compte introuvable.', 409: 'Dernier administrateur actif.' },
  },

  // ─── Contenu public ─────────────────────────────────────────────────────────
  PublicContentController_site: {
    tag: 'Contenu public',
    summary: 'Données communes du site public',
    description:
      'Catégories, étiquettes, années de publication, catégories contenant un article publié, couverture ' +
      'par défaut, textes de présentation des pages publiques (`pageTexts`, valeurs par défaut comprises) ' +
      'et médias correspondants. ' + publicRevalidation,
    ok: { ...json('Données communes du site public.'), headers: publicCacheHeaders },
    errors: { 304: 'Données inchangées depuis la dernière lecture (If-None-Match).' },
  },
  PublicContentController_home: {
    tag: 'Contenu public',
    summary: 'Accueil public',
    description:
      'Six derniers articles publiés, articles du carrousel (sélection complétée par les plus récents), durée ' +
      'd’affichage et médias des cartes. ' + publicRevalidation,
    ok: { ...json('Cartes de l’accueil.'), headers: publicCacheHeaders },
    errors: { 304: 'Accueil inchangé depuis la dernière lecture (If-None-Match).' },
  },
  PublicContentController_list: {
    tag: 'Contenu public',
    summary: 'Liste paginée et recherche des articles publiés',
    description:
      'Recherche dans le titre, le contenu, l’auteur, les catégories et les étiquettes (sans distinction de casse, ' +
      'accents respectés), filtres par année, période (jours civils Europe/Paris), catégorie et étiquette, tri et ' +
      'pagination (12 cartes par défaut). Une page au-delà de la dernière est ramenée à la dernière. Chaque carte ' +
      'contient l’extrait et les identifiants de ses médias, fournis dans `medias`. ' + publicRevalidation,
    ok: { ...json('Page de cartes d’articles, total et nombre de pages.'), headers: publicCacheHeaders },
    errors: { 304: 'Page inchangée depuis la dernière lecture (If-None-Match).' },
  },
  PublicContentController_article: {
    tag: 'Contenu public',
    summary: 'Article publié',
    description:
      'Version publiée d’un article et ses seuls médias (couverture, images, carrousels). ' + publicRevalidation,
    params: { slug: { description: 'Slug de l’article.' } },
    ok: { ...json('Article publié et médias affichés.'), headers: publicCacheHeaders },
    errors: { 304: 'Article inchangé depuis la dernière lecture (If-None-Match).', 404: 'Article introuvable ou non publié.' },
  },
  PublicContentController_suggested: {
    tag: 'Contenu public',
    summary: 'Articles suggérés',
    params: { id: uuidOf('de l’article') },
    ok: json('Articles publiés proches de l’article (`articles`) et médias de leurs cartes (`medias`).'),
    errors: { 404: 'Article introuvable ou non publié.' },
  },
  PublicContentController_image: {
    tag: 'Contenu public',
    summary: 'Image publique',
    description: 'Image utilisée par un contenu publié. Gère `If-None-Match` (304).',
    params: { id: uuidOf('du média') },
    ok: { ...binary('image/*', 'Fichier image.'), headers: etag },
    errors: { 304: 'Image inchangée.', 404: 'Image introuvable ou non publiée.' },
  },
  PublicContentController_imageVariant: {
    tag: 'Contenu public',
    summary: 'Déclinaison d’une image publique',
    description:
      'Version WebP réduite à la largeur demandée, générée à la première demande puis conservée ; l’original ' +
      'n’est jamais modifié. Mêmes conditions de visibilité que l’image originale, vérifiées à chaque requête, ' +
      'y compris avant une réponse 304 : une image dépubliée ou supprimée n’est plus servie. Réponse ' +
      '`Cache-Control: no-cache` avec un ETag. L’original est renvoyé tel quel (avec son propre ETag) s’il n’est ' +
      'pas plus large que la largeur demandée, s’il est animé ou si la conversion est impossible ou différée.',
    params: {
      id: uuidOf('du média'),
      width: { description: 'Largeur en pixels : 360, 768 ou 1200. Toute autre valeur : 404.', schema: { type: 'integer', enum: [360, 768, 1200] } },
    },
    ok: {
      description: 'Image WebP réduite, ou original (JPEG, PNG ou WebP).',
      content: { 'image/webp': { schema: { type: 'string', format: 'binary' } }, 'image/jpeg': { schema: { type: 'string', format: 'binary' } },
        'image/png': { schema: { type: 'string', format: 'binary' } } },
      headers: { ...etag, 'Cache-Control': publicCacheHeaders['Cache-Control'] },
    },
    errors: { 304: 'Image inchangée.', 404: 'Largeur non prévue, image introuvable ou non publiée.' },
  },
  PublicContentController_articlePdf: {
    tag: 'PDF',
    summary: 'PDF d’un bloc d’article publié',
    params: {
      id: uuidOf('de l’article'),
      blockId: uuidOf('du bloc'),
      mode: pdfMode,
      slide: { description: 'Position du PDF dans un carrousel.', required: false },
      page: { description: 'Numéro de page (modes `page` et `hd`).', required: false },
    },
    ok: { description: 'PDF, page WebP sans perte ou nombre de pages selon le mode.', content: pdfContent },
    errors: { 404: 'Article, bloc, PDF ou mode introuvable.' },
  },
  PublicContentController_associationPdf: {
    tag: 'PDF',
    summary: 'PDF d’un bloc de la page Association',
    params: {
      blockId: uuidOf('du bloc'),
      mode: pdfMode,
      slide: { description: 'Position du PDF dans un carrousel.', required: false },
      page: { description: 'Numéro de page (modes `page` et `hd`).', required: false },
    },
    ok: { description: 'PDF, page WebP sans perte ou nombre de pages selon le mode.', content: pdfContent },
    errors: { 404: 'Bloc, PDF ou mode introuvable.' },
  },
  PublicContentController_associationDocument: {
    tag: 'Documents',
    summary: 'Document d’un bloc de la page Association',
    params: {
      blockId: uuidOf('du bloc'),
      mediaId: uuidOf('du document'),
      mode: documentMode,
      page: { description: 'Numéro de page (modes `page`, `hd` et `text`).', required: false },
    },
    ok: { description: 'Contenu selon le mode.', content: documentContent },
    errors: { 404: 'Document introuvable, aperçu indisponible ou mode inconnu.' },
  },
  PublicContentController_associationGpxMap: {
    tag: 'Parcours GPX',
    summary: 'Carte du parcours d’un bloc de la page Association',
    params: { blockId: uuidOf('du bloc') },
    ok: json('Tracé simplifié et métadonnées du parcours.'),
    errors: { 404: 'Parcours introuvable ou carte masquée.' },
  },
  PublicContentController_associationGpx: {
    tag: 'Parcours GPX',
    summary: 'Télécharger le GPX d’un bloc de la page Association',
    params: { blockId: uuidOf('du bloc') },
    ok: binary('application/gpx+xml', 'Fichier GPX, avec son nom dans Content-Disposition.'),
    errors: { 404: 'Parcours introuvable ou téléchargement masqué.' },
  },
  PublicContentController_gpx: {
    tag: 'Parcours GPX',
    summary: 'Télécharger le GPX d’un article',
    params: { id: uuidOf('de l’article') },
    ok: binary('application/gpx+xml', 'Fichier GPX, avec son nom dans Content-Disposition.'),
    errors: { 404: 'Parcours introuvable.' },
  },
  PublicContentController_document: {
    tag: 'Documents',
    summary: 'Document d’un bloc d’article publié',
    params: {
      articleId: uuidOf('de l’article'),
      blockId: uuidOf('du bloc'),
      mediaId: uuidOf('du document'),
      mode: documentMode,
      page: { description: 'Numéro de page (modes `page`, `hd` et `text`).', required: false },
    },
    ok: { description: 'Contenu selon le mode.', content: documentContent },
    errors: { 404: 'Document introuvable, aperçu indisponible ou mode inconnu.' },
  },
  PublicContentController_gpxMap: {
    tag: 'Parcours GPX',
    summary: 'Carte du parcours d’un article',
    params: { id: uuidOf('de l’article') },
    ok: json('Tracé simplifié et métadonnées du parcours.'),
    errors: { 404: 'Parcours introuvable.' },
  },
  PublicContentController_gpxBlockMap: {
    tag: 'Parcours GPX',
    summary: 'Carte du parcours d’un bloc',
    params: { id: uuidOf('de l’article'), blockId: uuidOf('du bloc') },
    ok: json('Tracé simplifié et métadonnées du parcours.'),
    errors: { 404: 'Parcours introuvable.' },
  },
  PublicContentController_gpxBlock: {
    tag: 'Parcours GPX',
    summary: 'Télécharger le GPX d’un bloc',
    params: { id: uuidOf('de l’article'), blockId: uuidOf('du bloc') },
    ok: binary('application/gpx+xml', 'Fichier GPX, avec son nom dans Content-Disposition.'),
    errors: { 404: 'Parcours introuvable.' },
  },

  // ─── Articles (administration) ─────────────────────────────────────────────
  AdminArticlesController_content: {
    tag: 'Articles',
    summary: 'Instantané du contenu pour l’administration',
    description: 'Comme l’instantané public, avec les contenus non publiés. `metadata=1` limite la réponse aux métadonnées.',
    params: { metadata: { description: '`1` pour ne recevoir que les métadonnées.', required: false, schema: { type: 'string', enum: ['1'] } } },
    ok: json('Instantané du contenu.'),
  },
  AdminArticlesController_page: {
    tag: 'Articles',
    summary: 'Lister les articles',
    description: 'Par état (publiés par défaut), catégorie et recherche, avec pagination.',
    ok: json('Page d’articles.', pagedSchema('articles', ['publie', 'programme', 'brouillon', 'corbeille'])),
  },
  AdminArticlesController_publishedOptions: {
    tag: 'Articles',
    summary: 'Articles publiés proposés dans les sélecteurs',
    ok: list('Articles publiés (identifiant et titre).'),
  },
  AdminArticlesController_article: {
    tag: 'Articles',
    summary: 'Lire un article pour l’éditeur',
    params: { id: uuidOf('de l’article') },
    ok: json('Article avec ses versions de travail et publiée.'),
    errors: { 404: 'Article introuvable.' },
  },
  AdminArticlesController_carousel: {
    tag: 'Articles',
    summary: 'Composer le carrousel de l’accueil',
    description: 'Jusqu’à trois articles publiés, dans l’ordre d’affichage, et la durée d’affichage (5 à 20 s).',
    errors: { 409: 'Un article choisi n’est plus publié.' },
  },
  AdminArticlesController_create: {
    tag: 'Articles',
    summary: 'Créer un brouillon d’article',
    ok: json('Article créé.'),
    errors: { 409: '`draftId` désigne un brouillon d’un autre administrateur ou sans version.' },
  },
  AdminArticlesController_update: {
    tag: 'Articles',
    summary: 'Enregistrer la version de travail d’un article',
    description: '`expectedRevision` doit être la révision lue par l’éditeur : une révision périmée est refusée (409).',
    params: { id: uuidOf('de l’article') },
    ok: json('Article enregistré.'),
    errors: { 404: 'Article introuvable.', 409: 'Révision périmée (article modifié entre-temps) ou article à la corbeille.' },
  },
  AdminArticlesController_action: {
    tag: 'Articles',
    summary: 'Changer l’état d’un article (publication, programmation, dépublication, corbeille…)',
    description:
      'La programmation exige une date future (`at`). `confirmed: true` est exigé pour abandonner les modifications ' +
      'de travail, supprimer définitivement, et mettre à la corbeille un article programmé.',
    params: { id: uuidOf('de l’article') },
    ok: json('Article après l’action.'),
    errors: { 404: 'Article introuvable.', 409: 'Action incompatible avec l’état actuel de l’article, ou confirmation absente.' },
  },

  // ─── Catégories et étiquettes ──────────────────────────────────────────────
  AdminClassificationController_createClassification: {
    tag: 'Catégories et étiquettes',
    summary: 'Créer une catégorie ou une étiquette',
    params: { kind: { description: 'Nature de la classification.', schema: { type: 'string', enum: ['categories', 'tags'] } } },
    ok: json('Classification créée.'),
    errors: { 400: 'Nature inconnue ou saisie invalide (une catégorie a une icône ou une image, jamais les deux).', 409: 'Nom déjà utilisé (sans tenir compte de la casse).' },
  },
  AdminClassificationController_organizeCategories: {
    tag: 'Catégories et étiquettes',
    summary: 'Ordonner les catégories',
    description: 'Le classement doit contenir chaque catégorie une seule fois.',
    errors: { 409: 'Les catégories ont changé entre-temps.' },
  },
  AdminClassificationController_updateClassification: {
    tag: 'Catégories et étiquettes',
    summary: 'Modifier une catégorie ou une étiquette',
    params: {
      kind: { description: 'Nature de la classification.', schema: { type: 'string', enum: ['categories', 'tags'] } },
      id: uuidOf('de la classification'),
    },
    ok: json('Classification modifiée.'),
    errors: { 404: 'Classification introuvable.', 409: 'Nom déjà utilisé.' },
  },
  AdminClassificationController_removeClassification: {
    tag: 'Catégories et étiquettes',
    summary: 'Supprimer une catégorie ou une étiquette',
    description: 'Exige `confirmed: true`.',
    params: {
      kind: { description: 'Nature de la classification.', schema: { type: 'string', enum: ['categories', 'tags'] } },
      id: uuidOf('de la classification'),
    },
    errors: { 404: 'Classification introuvable.', 409: 'Confirmation absente.' },
  },

  // ─── Commentaires ───────────────────────────────────────────────────────────
  CommentsController_article: {
    tag: 'Commentaires',
    summary: 'Lire les commentaires d’un article',
    description: 'Avec un jeton d’accès, la réponse indique les commentaires modifiables par le lecteur.',
    security: 'optionalBearer',
    params: { id: uuidOf('de l’article') },
    ok: json('Fil des commentaires.'),
    errors: { 401: 'Jeton fourni mais invalide ou expiré.', 404: 'Article introuvable ou non publié.' },
  },
  CommentsController_create: {
    tag: 'Commentaires',
    summary: 'Commenter un article ou répondre',
    description: 'Une réponse ne peut viser qu’un commentaire de premier niveau.',
    params: { id: uuidOf('de l’article') },
    ok: json('Commentaire créé.'),
    errors: { 404: 'Article ou commentaire parent introuvable.' },
  },
  CommentsController_own: {
    tag: 'Commentaires',
    summary: 'Lister ses commentaires',
    ok: list('Commentaires du compte connecté.'),
  },
  CommentsController_profile: {
    tag: 'Commentaires',
    summary: 'Commentaires visibles d’un membre',
    params: { id: uuidOf('du compte') },
    ok: list('Commentaires publiés du membre.'),
  },
  CommentsController_edit: {
    tag: 'Commentaires',
    summary: 'Modifier son commentaire',
    params: { id: uuidOf('du commentaire') },
    errors: { 403: 'Commentaire d’un autre membre, ou origine refusée (protection CSRF).', 404: 'Commentaire introuvable.', 409: 'Commentaire supprimé.' },
  },
  CommentsController_remove: {
    tag: 'Commentaires',
    summary: 'Supprimer son commentaire',
    params: { id: uuidOf('du commentaire') },
    errors: { 403: 'Commentaire d’un autre membre, ou origine refusée (protection CSRF).', 404: 'Commentaire introuvable.', 409: 'Commentaire déjà supprimé.' },
  },
  AdminCommentsController_list: {
    tag: 'Commentaires',
    summary: 'Lister les commentaires (modération)',
    ok: json('Page de commentaires, avec parent et réponses.', pagedSchema('comments', ['tous', 'visibles', 'auteur', 'moderation'])),
  },
  AdminCommentsController_edit: {
    tag: 'Commentaires',
    summary: 'Modifier un commentaire (modération)',
    params: { id: uuidOf('du commentaire') },
    errors: { 404: 'Commentaire introuvable.', 409: 'Commentaire supprimé.' },
  },
  AdminCommentsController_moderate: {
    tag: 'Commentaires',
    summary: 'Masquer ou rétablir un commentaire',
    params: { id: uuidOf('du commentaire') },
    errors: { 404: 'Commentaire introuvable.', 409: 'Action incompatible avec l’état du commentaire.' },
  },

  // ─── Notifications ──────────────────────────────────────────────────────────
  NotificationsController_list: {
    tag: 'Notifications',
    summary: 'Lister ses notifications',
    description: 'Notifications de moins d’un an, de la plus récente à la plus ancienne.',
    ok: list('Notifications du compte connecté.', ref('Notification')),
  },
  NotificationsController_readAll: { tag: 'Notifications', summary: 'Tout marquer comme lu' },
  NotificationsController_read: {
    tag: 'Notifications',
    summary: 'Marquer une notification comme lue',
    params: { id: uuidOf('de la notification') },
    errors: { 404: 'Notification introuvable pour ce compte.' },
  },
  NotificationsController_removeAll: { tag: 'Notifications', summary: 'Supprimer toutes ses notifications' },
  NotificationsController_remove: {
    tag: 'Notifications',
    summary: 'Supprimer une notification',
    params: { id: uuidOf('de la notification') },
    errors: { 404: 'Notification introuvable pour ce compte.' },
  },

  // ─── Médiathèque ────────────────────────────────────────────────────────────
  AdminMediaController_browseMedia: {
    tag: 'Médiathèque',
    summary: 'Parcourir la médiathèque',
    description: 'Filtres par dossier, type, recherche, média exclu (`exclude`) et pagination.',
    ok: json('Page de médias.', {
      type: 'object',
      required: ['total', 'pageSize', 'pdfMaxBytes', 'items'],
      properties: {
        total: { type: 'integer' },
        pageSize: { type: 'integer' },
        pdfMaxBytes: { type: 'integer', description: 'Taille maximale d’un PDF importé, en octets.' },
        items: { type: 'array', items: { type: 'object' } },
      },
    }),
  },
  AdminMediaController_mediaFolders: {
    tag: 'Médiathèque',
    summary: 'Lister les dossiers',
    ok: list('Dossiers de la médiathèque.'),
  },
  AdminMediaController_createMediaFolder: {
    tag: 'Médiathèque',
    summary: 'Créer un dossier',
    ok: json('Dossier créé.'),
    errors: { 409: 'Nom déjà utilisé à cet emplacement.' },
  },
  AdminMediaController_renameMediaFolder: {
    tag: 'Médiathèque',
    summary: 'Renommer un dossier',
    params: { id: uuidOf('du dossier') },
    errors: { 404: 'Dossier introuvable.', 409: 'Nom déjà utilisé à cet emplacement.' },
  },
  AdminMediaController_deleteMediaFolder: {
    tag: 'Médiathèque',
    summary: 'Supprimer un dossier',
    description: 'Exige `confirmed: true`.',
    params: { id: uuidOf('du dossier') },
    errors: { 404: 'Dossier introuvable.', 409: 'Un élément du dossier porte un nom déjà utilisé à la racine, où son contenu serait replacé.' },
  },
  AdminMediaController_moveMedia: {
    tag: 'Médiathèque',
    summary: 'Déplacer des médias',
    errors: { 404: 'Média ou dossier introuvable.', 409: 'Nom déjà utilisé dans le dossier de destination.' },
  },
  AdminMediaController_classifyMedia: {
    tag: 'Médiathèque',
    summary: 'Classer un média',
    params: { id: uuidOf('du média') },
    errors: { 404: 'Média introuvable.' },
  },
  AdminMediaController_mediaDetails: {
    tag: 'Médiathèque',
    summary: 'Détail d’un média',
    params: { id: uuidOf('du média') },
    ok: json('Métadonnées et usages du média ; `usage.articles` : une entrée par article (identifiant, titre, statut, versions concernées).'),
    errors: { 404: 'Média introuvable.' },
  },
  AdminMediaController_thumbnail: {
    tag: 'Médiathèque',
    summary: 'Miniature d’un média',
    description: 'Gère `If-None-Match` (304).',
    params: { id: uuidOf('du média') },
    ok: { ...binary('image/*', 'Miniature.'), headers: etag },
    errors: { 304: 'Miniature inchangée.', 404: 'Média introuvable.' },
  },
  AdminMediaController_image: {
    tag: 'Médiathèque',
    summary: 'Fichier d’origine d’un média',
    description: 'Gère `If-None-Match` (304).',
    params: { id: uuidOf('du média') },
    ok: { ...binary('image/*', 'Fichier d’origine.'), headers: etag },
    errors: { 304: 'Fichier inchangé.', 404: 'Média introuvable.' },
  },
  AdminMediaController_upload: {
    tag: 'Médiathèque',
    summary: 'Importer une image',
    upload: { field: 'image', description: 'Image (20 Mio maximum).' },
    params: { folderId },
    ok: json('Média créé.'),
    errors: {
      409: 'Nom déjà utilisé à cet emplacement.',
      415: 'Format d’image non pris en charge.',
      422: 'Image illisible ou hors limites (dimensions, animation).',
    },
  },
  AdminMediaController_metadata: {
    tag: 'Médiathèque',
    summary: 'Modifier les métadonnées d’une image',
    params: { id: uuidOf('du média') },
    errors: { 400: 'Texte alternatif manquant ou saisie invalide.', 404: 'Média introuvable.', 409: 'Nom déjà utilisé à cet emplacement.' },
  },
  AdminMediaController_replace: {
    tag: 'Médiathèque',
    summary: 'Remplacer le fichier d’une image',
    description: 'Le média garde son identifiant : les contenus qui l’utilisent affichent le nouveau fichier.',
    upload: { field: 'image', description: 'Nouvelle image (20 Mio maximum).' },
    params: { id: uuidOf('du média') },
    errors: {
      404: 'Média introuvable.',
      415: 'Format d’image non pris en charge.',
      422: 'Image illisible ou hors limites (dimensions, animation).',
    },
  },
  AdminMediaController_replacementPlan: {
    tag: 'Médiathèque',
    summary: 'Aperçu du remplacement d’une image par une image existante',
    description:
      'Inventaire des références de l’image : remplaçables (versions de travail et publiées des articles hors corbeille, ' +
      'page Association, catégories, bannière et image par défaut des articles) et protégées (articles dans la corbeille, ' +
      'avatars, image déjà présente dans la bannière). `target` précise les conflits propres à l’image de remplacement.',
    params: {
      id: uuidOf('de l’image à remplacer'),
      target: { description: 'Identifiant de l’image de remplacement.', required: false },
    },
    ok: json('Références remplaçables et protégées, avec leurs nombres (`replaceableCount`, `protectedCount`).'),
    errors: { 400: 'Image de remplacement identique, indisponible ou incompatible.', 404: 'Image introuvable ou non remplaçable.' },
  },
  AdminMediaController_replaceWithMedia: {
    tag: 'Médiathèque',
    summary: 'Remplacer une image par une image existante',
    description:
      'Opération globale et atomique : les références remplaçables désignent l’image choisie, sans copie de fichier ni ' +
      'nouveau média. L’image d’origine n’est jamais supprimée ; les références protégées la conservent. ' +
      '`expectedReferences` reprend `replaceableCount` de l’aperçu et `confirmed` doit valoir `true`.',
    params: { id: uuidOf('de l’image à remplacer') },
    ok: json('Nombre de références remplacées et références protégées conservées.'),
    errors: {
      400: 'Image de remplacement identique, indisponible ou incompatible, ou aucune référence modifiable.',
      404: 'Image introuvable ou non remplaçable.',
      409: 'Les contenus ont changé depuis l’aperçu : rien n’a été modifié.',
    },
  },
  AdminMediaController_delete: {
    tag: 'Médiathèque',
    summary: 'Supprimer un média',
    params: { id: uuidOf('du média') },
    errors: { 404: 'Média introuvable.', 409: 'Média encore utilisé par un contenu.' },
  },

  // ─── PDF ────────────────────────────────────────────────────────────────────
  AdminMediaController_libraryPdf: {
    tag: 'PDF',
    summary: 'Consulter un PDF de la médiathèque',
    params: { id: uuidOf('du PDF') },
    ok: binary('application/pdf', 'Document PDF.'),
    errors: { 404: 'PDF introuvable.' },
  },
  AdminMediaController_articlePdf: {
    tag: 'PDF',
    summary: 'PDF d’un bloc d’article (aperçu administrateur)',
    description: 'Comme la route publique, y compris pour un article non publié.',
    params: {
      id: uuidOf('de l’article'),
      blockId: uuidOf('du bloc'),
      mode: pdfMode,
      slide: { description: 'Position du PDF dans un carrousel.', required: false },
      page: { description: 'Numéro de page (modes `page` et `hd`).', required: false },
    },
    ok: { description: 'PDF, page WebP sans perte ou nombre de pages selon le mode.', content: pdfContent },
    errors: { 404: 'Article, bloc, PDF ou mode introuvable.' },
  },
  AdminMediaController_pdfVisual: {
    tag: 'PDF',
    summary: 'Générer le visuel d’un PDF',
    description: 'Produit l’image de couverture du PDF, utilisable comme visuel.',
    params: { id: uuidOf('du PDF') },
    ok: json('Visuel du PDF.'),
    errors: { 404: 'PDF introuvable.' },
  },
  AdminMediaController_uploadPdf: {
    tag: 'PDF',
    summary: 'Importer un PDF',
    description: 'Le PDF est contrôlé dans un processus isolé avant d’être enregistré.',
    upload: { field: 'file', description: 'Document PDF (taille maximale fixée par PDF_MAX_MIB, 20 Mio par défaut).' },
    params: { folderId },
    ok: json('Média créé.'),
    errors: { 409: 'Nom déjà utilisé à cet emplacement.', 415: 'Fichier non PDF ou PDF refusé.' },
  },

  // ─── Documents ──────────────────────────────────────────────────────────────
  AdminMediaController_uploadDocument: {
    tag: 'Documents',
    summary: 'Importer un document',
    description:
      'Formats acceptés : DOCX, XLSX, PPTX, ODT, ODS, ODP, TXT, CSV et RTF. Les documents bureautiques sont ' +
      'convertis en aperçu par un service isolé, sans réseau.',
    upload: { field: 'file', description: 'Document (20 Mio, 50 Mio pour une présentation PPTX ou ODP).' },
    params: { folderId },
    ok: json('Média créé ; la conversion se poursuit en arrière-plan.'),
    errors: {
      409: 'Nom déjà utilisé à cet emplacement.',
      415: 'Extension ou type de fichier refusé.',
    },
  },
  AdminMediaController_document: {
    tag: 'Documents',
    summary: 'Document de la médiathèque',
    params: {
      mediaId: uuidOf('du document'),
      mode: documentMode,
      page: { description: 'Numéro de page (modes `page`, `hd` et `text`).', required: false },
    },
    ok: { description: 'Contenu selon le mode.', content: documentContent },
    errors: { 404: 'Document introuvable, aperçu indisponible ou mode inconnu.' },
  },
  AdminMediaController_retryDocument: {
    tag: 'Documents',
    summary: 'Relancer la conversion d’un document',
    params: { mediaId: uuidOf('du document') },
    errors: { 409: 'Ce document ne peut pas être remis en conversion.' },
  },

  // ─── Parcours GPX (administration) ─────────────────────────────────────────
  AdminTrailsController_listGpx: {
    tag: 'Parcours GPX',
    summary: 'Lister les parcours GPX',
    ok: list('Parcours de la médiathèque.'),
  },
  AdminTrailsController_findAddress: {
    tag: 'Parcours GPX',
    summary: 'Rechercher une adresse',
    description: 'Géocodage d’une adresse pour placer un bloc de localisation.',
    ok: list('Adresses candidates avec leurs coordonnées.'),
  },
  AdminTrailsController_gpxPreview: {
    tag: 'Parcours GPX',
    summary: 'Aperçu d’un parcours enregistré',
    params: { id: uuidOf('du parcours') },
    ok: json('Tracé et statistiques du parcours.'),
    errors: { 404: 'Parcours introuvable.' },
  },
  AdminTrailsController_enrichGpx: {
    tag: 'Parcours GPX',
    summary: 'Compléter les altitudes d’un parcours',
    description: 'Interroge le service d’altimétrie de l’IGN.',
    params: { id: uuidOf('du parcours') },
    ok: json('Parcours mis à jour.'),
    errors: { 404: 'Parcours introuvable.' },
  },
  AdminTrailsController_previewGpxUpload: {
    tag: 'Parcours GPX',
    summary: 'Analyser un GPX avant import',
    description: 'Lit le fichier sans l’enregistrer.',
    upload: { field: 'file', description: 'Fichier GPX (5 Mio maximum).' },
    ok: json('Tracé et statistiques du fichier.'),
  },
  AdminTrailsController_uploadGpx: {
    tag: 'Parcours GPX',
    summary: 'Importer un parcours GPX',
    upload: { field: 'file', description: 'Fichier GPX (5 Mio maximum).' },
    params: { folderId },
    ok: json('Parcours créé.'),
    errors: { 409: 'Nom déjà utilisé à cet emplacement.' },
  },

  // ─── Association ────────────────────────────────────────────────────────────
  AssociationController_get: {
    tag: 'Association',
    summary: 'Lire la fiche de l’association',
    ok: json('Coordonnées et présentation de l’association.'),
  },
  AssociationController_adminGet: {
    tag: 'Association',
    summary: 'Lire la fiche de l’association pour l’éditeur',
    description: 'Comme la lecture publique, avec les références internes des blocs (PDF, GPX, documents bloqués).',
    ok: json('Coordonnées et présentation de l’association.'),
  },
  AssociationController_update: {
    tag: 'Association',
    summary: 'Modifier la fiche de l’association',
    description: 'Les blocs sont ceux des articles. La page étant publiée dès l’enregistrement, chaque bloc doit être complet.',
    ok: json('Fiche enregistrée.'),
  },

  // ─── Contact ────────────────────────────────────────────────────────────────
  ContactController_create: {
    tag: 'Contact',
    summary: 'Envoyer un message de contact',
    description:
      'Le message doit contenir au moins 20 caractères et le sujet tenir sur une ligne. Le champ `site_web` est un ' +
      'piège à robots : rempli, le message est ignoré avec la même réponse.',
  },
  AdminContactController_list: {
    tag: 'Contact',
    summary: 'Lister les messages',
    ok: json('Page de messages avec leurs réponses.', pagedSchema('messages', ['tous', 'nonLus'])),
  },
  AdminContactController_unread: {
    tag: 'Contact',
    summary: 'Nombre de messages non lus',
    ok: json('Compteur.', ref('UnreadCount')),
  },
  AdminContactController_readAll: { tag: 'Contact', summary: 'Tout marquer comme lu' },
  AdminContactController_read: {
    tag: 'Contact',
    summary: 'Marquer un message comme lu ou non lu',
    params: { id: uuidOf('du message') },
    errors: { 404: 'Message introuvable.' },
  },
  AdminContactController_remove: {
    tag: 'Contact',
    summary: 'Supprimer un message',
    params: { id: uuidOf('du message') },
    errors: { 404: 'Message introuvable.', 409: 'Une réponse dont l’issue est inconnue doit d’abord être résolue.' },
  },
  AdminContactController_reply: {
    tag: 'Contact',
    summary: 'Répondre à un message par courriel',
    description:
      'Idempotente : `operationId`, généré une fois par réponse rédigée, permet de renvoyer la même requête sans ' +
      'second envoi. Un même identifiant ne peut pas servir à envoyer un autre texte.',
    params: { id: uuidOf('du message') },
    ok: json('État de l’envoi.', ref('ContactReply')),
    errors: {
      404: 'Message introuvable.',
      409: 'Identifiant déjà utilisé pour un autre contenu, ou réponse précédente non résolue.',
      503: 'Envoi de courriels non configuré.',
    },
  },
  AdminContactController_resolveReply: {
    tag: 'Contact',
    summary: 'Résoudre une réponse à l’issue inconnue',
    description: 'Après vérification chez le relais SMTP, indique si la réponse est partie (`SENT`) ou non (`FAILED`).',
    params: { id: uuidOf('du message'), replyId: uuidOf('de la réponse') },
    ok: json('Réponse mise à jour.', ref('ContactReply')),
    errors: { 404: 'Réponse introuvable.', 409: 'La réponse n’est pas dans l’état UNCERTAIN.' },
  },

  // ─── Bandeau d'accueil ──────────────────────────────────────────────────────
  HomeBannerController_get: {
    tag: 'Bandeau d’accueil',
    summary: 'Lire le bandeau d’accueil',
    ok: json('Bandeau actif, ou `banner: null`.', { type: 'object', properties: { banner: { type: 'object', nullable: true } } }),
  },
  HomeBannerController_getAdmin: {
    tag: 'Bandeau d’accueil',
    summary: 'Lire le bandeau d’accueil (administration)',
    ok: json('Bandeau, même inactif.', { type: 'object', properties: { banner: { type: 'object', nullable: true } } }),
  },
  HomeBannerController_update: {
    tag: 'Bandeau d’accueil',
    summary: 'Modifier le bandeau d’accueil',
    description: 'Le lien éventuel vise une seule destination : un article publié ou un chemin interne.',
    ok: json('Bandeau enregistré.', { type: 'object', properties: { banner: { type: 'object', nullable: true } } }),
  },

  // ─── Textes des pages publiques ─────────────────────────────────────────────
  PageTextsController_read: {
    tag: 'Textes des pages',
    summary: 'Lire les textes de présentation d’une page publique',
    description: 'Textes affichés, valeurs par défaut, longueurs maximales et révision à renvoyer lors de l’enregistrement.',
    ok: json('Textes de la page.'),
    params: { page: editablePage },
  },
  PageTextsController_write: {
    tag: 'Textes des pages',
    summary: 'Modifier les textes de présentation d’une page publique',
    description: 'Tous les textes de la page sont envoyés. Les titres sont obligatoires ; les espaces de début et de fin sont retirés.',
    ok: json('Textes enregistrés.'),
    errors: { 409: 'Les textes ont changé depuis leur lecture (`expectedRevision` périmée).' },
    params: { page: editablePage },
  },
  PageTextsController_restore: {
    tag: 'Textes des pages',
    summary: 'Rétablir les textes d’origine d’une page publique',
    ok: json('Textes d’origine de la page.'),
    errors: { 409: 'Les textes ont changé depuis leur lecture (`expectedRevision` périmée).' },
    params: { page: editablePage },
  },

  // ─── Newsletter ─────────────────────────────────────────────────────────────
  NewsletterController_availability: {
    tag: 'Newsletter',
    summary: 'Inscriptions à la newsletter ouvertes ou non',
    description: 'Faux tant que la newsletter n’est pas volontairement activée et configurée : le site masque alors les formulaires. Une panne temporaire de Resend ne ferme pas les inscriptions.',
    ok: json('Disponibilité.', { type: 'object', properties: { available: { type: 'boolean' } } }),
  },
  NewsletterController_subscribe: {
    tag: 'Newsletter',
    summary: 'Demander l’abonnement à la newsletter',
    description: 'Envoie un e-mail de confirmation (double opt-in, lien valable 48 heures). La réponse est identique que l’adresse soit nouvelle, en attente ou déjà abonnée.',
    ok: json('Demande prise en compte.', { type: 'object', properties: { message: { type: 'string' } } }),
    errors: { 503: 'Inscriptions fermées ou envoi d’e-mails indisponible.' },
  },
  NewsletterController_confirm: {
    tag: 'Newsletter',
    summary: 'Confirmer un abonnement',
    description: 'Jeton à usage unique reçu par e-mail. Rattache l’abonnement au compte demandeur si son adresse est identique.',
    ok: json('Abonnement confirmé.', { type: 'object', properties: { confirmed: { type: 'boolean' } } }),
  },
  NewsletterController_me: {
    tag: 'Newsletter',
    summary: 'État de l’abonnement du compte connecté',
    ok: json('État (NONE, PENDING, ACTIVE ou UNSUBSCRIBED), adresse du compte et ouverture des inscriptions.'),
  },
  NewsletterController_subscribeMe: {
    tag: 'Newsletter',
    summary: 'Abonner le compte connecté',
    description: 'Envoie un e-mail de confirmation à l’adresse du compte ; l’abonnement n’est actif qu’après confirmation.',
    ok: json('Nouvel état de l’abonnement.'),
    errors: { 503: 'Inscriptions fermées ou envoi d’e-mails indisponible.' },
  },
  NewsletterController_unsubscribeMe: {
    tag: 'Newsletter',
    summary: 'Désabonner le compte connecté',
    ok: json('Nouvel état de l’abonnement.'),
  },
  NewsletterWebhookController_resend: {
    tag: 'Newsletter',
    summary: 'Webhook Resend (événements de contact)',
    description: 'Appel de serveur à serveur signé (en-têtes svix-id, svix-timestamp, svix-signature). Seuls les désabonnements globaux, les retraits du Topic CAPSC (contact.topics.updated) et les suppressions de contacts sont pris en compte.',
    ok: json('Événement reçu.'),
    errors: { 403: 'Signature absente, invalide ou expirée.', 503: 'Secret de webhook non configuré.' },
  },
  AdminNewsletterController_sendSettings: {
    tag: 'Newsletter',
    summary: 'Lire les paramètres d’envoi',
    description: 'Mode (`INDIVIDUAL` : un courriel par publication ; `WEEKLY` : récapitulatif hebdomadaire), jour ISO (1 = lundi … 7 = dimanche), heure de Paris, prochain récapitulatif (null en envoi immédiat) et nombre d’articles en attente.',
    ok: json('Paramètres d’envoi.'),
  },
  AdminNewsletterController_updateSendSettings: {
    tag: 'Newsletter',
    summary: 'Modifier les paramètres d’envoi',
    description: 'Corps `{ mode, weekday, time: "HH:MM" }`, heure de Paris (changements d’heure gérés). Un changement n’envoie rien rétroactivement et ne crée aucun doublon : les articles en attente rejoignent le prochain récapitulatif, ou partent aussitôt dans un récapitulatif unique lors du passage à l’envoi immédiat. Journalisé.',
    ok: json('Paramètres enregistrés.'),
    errors: { 400: 'Mode, jour ou heure invalide.' },
  },
  AdminNewsletterController_stats: {
    tag: 'Newsletter',
    summary: 'Compteurs des abonnements',
    ok: json('Abonnés actifs, confirmations en attente, désabonnés, synchronisations en échec (dont désinscriptions, qui suspendent les campagnes).'),
  },
  AdminNewsletterController_list: {
    tag: 'Newsletter',
    summary: 'Liste des abonnements',
    ok: json('Page d’abonnements.', pagedSchema('subscriptions', ['tous', 'actifs'])),
  },
  AdminNewsletterController_unsubscribe: {
    tag: 'Newsletter',
    summary: 'Désabonner une adresse',
    params: { id: uuidOf('de l’abonnement') },
  },
  AdminNewsletterController_resync: {
    tag: 'Newsletter',
    summary: 'Relancer la synchronisation d’un abonnement avec Resend',
    description: 'Seulement pour une synchronisation en échec, après correction de la cause (clé, segment). Journalisé sans l’adresse.',
    errors: { 409: 'La synchronisation n’est pas en échec.' },
    params: { id: uuidOf('de l’abonnement') },
  },
  AdminNewsletterController_campaigns: {
    tag: 'Newsletter',
    summary: 'Historique des campagnes',
    description: '« Envoyée » signifie acceptée par Resend, pas reçue par les destinataires. Un récapitulatif (`kind: DIGEST`) indique sa période et son nombre d’articles ; les annonces qu’il regroupe n’apparaissent pas séparément.',
    ok: json('Page de campagnes.', pagedSchema('campaigns', ['tous'])),
  },
  AdminNewsletterController_retry: {
    tag: 'Newsletter',
    summary: 'Relancer une campagne',
    description: 'Seulement pour une campagne (annonce ou récapitulatif) échouée ou à vérifier, dans le délai d’envoi. Un Broadcast existant est relu avant tout envoi.',
    errors: { 409: 'Relance impossible sans risque de double envoi.' },
    params: { id: uuidOf('de la campagne') },
  },
  AdminNewsletterController_configuration: {
    tag: 'Newsletter',
    summary: 'État de la configuration Resend',
    description: 'Aucune valeur secrète : seulement leur présence.',
    ok: json('Configuration.'),
  },
  AdminNewsletterController_check: {
    tag: 'Newsletter',
    summary: 'Vérifier la configuration auprès de Resend',
    description: 'Sur demande uniquement, au plus toutes les 10 secondes : lecture du segment puis de la consommation du compte Resend (GET /usage, partagée par tous les projets du compte). Une consommation indisponible ne fait pas échouer la vérification.',
    ok: json('Résultat, date de vérification et consommation (null si indisponible).'),
  },

  // ─── Décorations ────────────────────────────────────────────────────────────
  DecorationsController_active: {
    tag: 'Décorations',
    summary: 'Décoration active',
    ok: json('Décoration en cours, s’il y en a une.'),
  },
  DecorationsController_list: {
    tag: 'Décorations',
    summary: 'Lister les décorations programmées',
    ok: list('Programmations.'),
  },
  DecorationsController_create: {
    tag: 'Décorations',
    summary: 'Programmer une décoration',
    ok: json('Programmation créée.', ref('Identifier')),
    errors: { 409: 'La période chevauche une autre programmation.' },
  },
  DecorationsController_update: {
    tag: 'Décorations',
    summary: 'Modifier une programmation',
    params: { id: uuidOf('de la programmation') },
    ok: json('Programmation modifiée.', ref('Identifier')),
    errors: { 404: 'Programmation introuvable.', 409: 'La période chevauche une autre programmation.' },
  },
  DecorationsController_state: {
    tag: 'Décorations',
    summary: 'Activer ou désactiver une programmation',
    params: { id: uuidOf('de la programmation') },
    ok: json('Programmation modifiée.', ref('Identifier')),
    errors: { 404: 'Programmation introuvable.', 409: 'La période chevauche une autre programmation.' },
  },
  DecorationsController_remove: {
    tag: 'Décorations',
    summary: 'Supprimer une programmation',
    params: { id: uuidOf('de la programmation') },
    errors: { 404: 'Programmation introuvable.' },
  },

  // ─── Tableau de bord et journal ────────────────────────────────────────────
  AdminController_overview: {
    tag: 'Tableau de bord et journal',
    summary: 'Synthèse du tableau de bord',
    ok: json('Compteurs, articles programmés et dernières activités.', ref('AdminOverview')),
  },
  AdminController_journal: {
    tag: 'Tableau de bord et journal',
    summary: 'Consulter le journal d’activité',
    description: 'Filtres par auteur (`actor`), action, cible, période (`from`, `before`) et recherche (`element`), avec pagination.',
    params: { actor: journalActor },
    ok: json('Page du journal.', {
      type: 'object',
      required: ['entries', 'total', 'page', 'limit', 'pages', 'totals', 'actors'],
      properties: {
        entries: { type: 'array', items: { type: 'object' } },
        total: { type: 'integer' },
        page: { type: 'integer' },
        limit: { type: 'integer' },
        pages: { type: 'integer' },
        totals: { type: 'object', properties: { tous: { type: 'integer' } } },
        actors: {
          type: 'array',
          items: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, label: { type: 'string' } } },
        },
      },
    }),
    errors: { 400: 'Filtres invalides (période incohérente notamment).' },
  },
  AdminController_removeAll: {
    tag: 'Tableau de bord et journal',
    summary: 'Vider le journal',
    description: 'Exige `confirmation: "VIDER"`. Seule subsiste l’entrée qui retrace cette suppression.',
    ok: json('Nombre d’entrées supprimées.', ref('DeletedCount')),
  },
  AdminController_removeFiltered: {
    tag: 'Tableau de bord et journal',
    summary: 'Supprimer les entrées filtrées du journal',
    description: 'Exige `confirmation: "SUPPRIMER"` et au moins un filtre ; toutes les pages sont concernées.',
    params: { actor: journalActor },
    ok: json('Nombre d’entrées supprimées.', ref('DeletedCount')),
    errors: { 400: 'Aucun filtre, filtres invalides ou confirmation absente.' },
  },
  AdminController_remove: {
    tag: 'Tableau de bord et journal',
    summary: 'Supprimer une entrée du journal',
    description: 'Exige `confirmed: true`. La suppression est elle-même tracée.',
    params: { id: uuidOf('de l’entrée') },
    errors: { 404: 'Entrée introuvable.' },
  },

  // ─── Statistiques ───────────────────────────────────────────────────────────
  TrafficController_record: {
    tag: 'Statistiques',
    summary: 'Enregistrer une page vue',
    description:
      'Mesure anonyme envoyée par le front après consentement (`consent: true`). Les requêtes sans origine du ' +
      'site et celles des robots sont ignorées avec la même réponse.',
  },
  AdminTrafficController_report: {
    tag: 'Statistiques',
    summary: 'Rapport de fréquentation',
    description: 'Période de 7, 30 ou 90 jours (90 jours de conservation).',
    ok: json('Totaux, série quotidienne, pages et articles les plus vus.', ref('TrafficReport')),
  },
};
