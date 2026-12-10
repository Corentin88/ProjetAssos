import type { SchemaObject } from '@nestjs/swagger';

/**
 * Schémas de réponse partagés, recopiés des objets réellement renvoyés par les services.
 * Seuls les champs effectivement présents dans les réponses sont décrits ; un schéma volontairement
 * ouvert (`type: object` sans propriétés) signale une structure riche décrite par la route en prose.
 */

const dateTime = { type: 'string', format: 'date-time' } as const;
const uuid = { type: 'string', format: 'uuid' } as const;
const integer = { type: 'integer', minimum: 0 } as const;
const epochMs = { type: 'integer', description: 'Horodatage en millisecondes depuis le 1er janvier 1970 (UTC).' } as const;

export const sharedSchemas: Record<string, SchemaObject> = {
  ErrorResponse: {
    type: 'object',
    description:
      'Corps de toutes les erreurs. Le message est un libellé générique, sauf pour les refus métier ' +
      '(saisie, fichier, conflit de nom, nouvel essai plus tard) dont le texte est destiné à l’utilisateur.',
    required: ['statusCode', 'message'],
    properties: {
      statusCode: { type: 'integer', example: 400 },
      message: { type: 'string', example: 'Requête invalide.' },
      code: {
        type: 'string',
        enum: ['GOOGLE_ACCOUNT_ALREADY_LINKED'],
        description: 'Présent uniquement quand le compte Google est déjà lié à un autre compte.',
      },
    },
  },
  AccessToken: {
    type: 'object',
    required: ['accessToken', 'tokenType', 'expiresIn'],
    properties: {
      accessToken: { type: 'string', description: 'Jeton d’accès JWT à présenter dans l’en-tête `Authorization: Bearer`.' },
      tokenType: { type: 'string', enum: ['Bearer'] },
      expiresIn: { type: 'integer', enum: [900], description: 'Durée de validité du jeton d’accès, en secondes (15 minutes).' },
    },
  },
  SessionTiming: {
    type: 'object',
    required: ['sessionId', 'now', 'absoluteExpiresAt', 'inactivityExpiresAt'],
    properties: {
      sessionId: uuid,
      now: { ...epochMs, description: 'Heure du serveur (ms), pour corriger le décalage d’horloge du navigateur.' },
      absoluteExpiresAt: { ...epochMs, description: 'Échéance absolue de la session (ms).' },
      inactivityExpiresAt: { ...epochMs, description: 'Échéance d’inactivité, repoussée par POST /auth/activity (ms).' },
    },
  },
  SessionSummary: {
    type: 'object',
    required: ['id', 'createdAt', 'expiresAt', 'current'],
    properties: {
      id: uuid,
      createdAt: dateTime,
      expiresAt: { ...dateTime, description: 'Échéance absolue de la session.' },
      current: { type: 'boolean', description: 'Vrai pour la session qui effectue la requête.' },
    },
  },
  GoogleAuthorization: {
    type: 'object',
    required: ['authorizationUrl'],
    properties: {
      authorizationUrl: { type: 'string', format: 'uri', description: 'Adresse Google vers laquelle le navigateur doit être redirigé.' },
    },
  },
  Health: {
    type: 'object',
    required: ['status'],
    properties: { status: { type: 'string', enum: ['ok'] } },
  },
  Identifier: {
    type: 'object',
    required: ['id'],
    properties: { id: uuid },
  },
  DeletedCount: {
    type: 'object',
    required: ['deleted'],
    properties: { deleted: { ...integer, description: 'Nombre d’entrées réellement supprimées par PostgreSQL.' } },
  },
  UnreadCount: {
    type: 'object',
    required: ['count'],
    properties: { count: integer },
  },
  Notification: {
    type: 'object',
    required: ['id', 'userId', 'type', 'titre', 'texte', 'at', 'lue'],
    properties: {
      id: uuid,
      userId: uuid,
      type: { type: 'string', enum: ['compte', 'moderation', 'interaction'] },
      titre: { type: 'string' },
      texte: { type: 'string' },
      at: dateTime,
      lue: { type: 'boolean' },
      link: {
        type: 'string',
        description: 'Chemin du front vers l’article concerné, présent seulement si l’article est encore publié.',
        example: '/actualites/exemple-de-sortie#commentaire-00000000-0000-4000-8000-000000000000',
      },
    },
  },
  OwnProfile: {
    type: 'object',
    required: ['id', 'email', 'role', 'status', 'createdAt', 'firstName', 'lastName', 'avatar', 'publicNameFormat',
      'hasPersonalAvatar', 'googleAvatar', 'pendingEmail', 'authMethods'],
    properties: {
      id: uuid,
      email: { type: 'string', format: 'email', example: 'membre@example.org' },
      role: { type: 'string', enum: ['USER', 'ADMIN'] },
      status: { type: 'string', enum: ['ACTIVE', 'SUSPENDED'] },
      createdAt: dateTime,
      lastActiveAt: { ...dateTime, nullable: true },
      firstName: { type: 'string', example: 'Camille' },
      lastName: { type: 'string', example: 'Exemple' },
      avatar: { type: 'object', description: 'Avatar affiché (photo personnelle, photo Google, avatar prédéfini ou initiales).' },
      publicNameFormat: { type: 'string', description: 'Format du nom public effectivement appliqué.' },
      hasPersonalAvatar: { type: 'boolean' },
      googleAvatar: { type: 'string', nullable: true, description: 'Adresse de la photo Google, si un compte Google est lié.' },
      pendingEmail: { type: 'string', format: 'email', nullable: true, description: 'Nouvelle adresse en attente de confirmation.' },
      authMethods: { type: 'array', items: { type: 'string', enum: ['password', 'google'] } },
    },
  },
  PublicProfile: {
    type: 'object',
    required: ['id', 'firstName', 'lastInitial', 'publicName', 'createdAt', 'avatar', 'commentCount'],
    properties: {
      id: uuid,
      firstName: { type: 'string', example: 'Camille' },
      lastInitial: { type: 'string', example: 'E' },
      publicName: { type: 'string', example: 'Camille E.' },
      createdAt: dateTime,
      avatar: { type: 'object' },
      commentCount: { ...integer, description: 'Commentaires visibles sur des articles publiés.' },
    },
  },
  EmailChangeResult: {
    type: 'object',
    required: ['emailConfirmationRequested', 'emailConfirmationSent'],
    properties: {
      emailConfirmationRequested: { type: 'boolean', description: 'Vrai si l’adresse a changé et doit être confirmée.' },
      emailConfirmationSent: { type: 'boolean', description: 'Faux si le courriel de confirmation n’a pas pu partir (SMTP indisponible).' },
    },
  },
  ContactReply: {
    type: 'object',
    required: ['id', 'smtpMessageId', 'createdAt', 'updatedAt', 'status'],
    properties: {
      id: { ...uuid, description: 'Identifiant d’opération fourni par le client (idempotence).' },
      smtpMessageId: { type: 'string' },
      createdAt: dateTime,
      updatedAt: dateTime,
      status: {
        type: 'string',
        enum: ['PENDING', 'SENT', 'FAILED', 'UNCERTAIN'],
        description: 'UNCERTAIN : l’issue de l’envoi est inconnue ; l’administrateur doit la confirmer avant toute nouvelle réponse.',
      },
    },
  },
  TrafficReport: {
    type: 'object',
    required: ['totals', 'series', 'pages', 'articles'],
    properties: {
      totals: {
        type: 'object',
        required: ['pageViews', 'visits'],
        properties: { pageViews: integer, visits: integer },
      },
      series: {
        type: 'array',
        description: 'Une entrée par jour (fuseau Europe/Paris), jours sans visite compris.',
        items: {
          type: 'object',
          required: ['day', 'pageViews', 'visits'],
          properties: { day: { type: 'string', format: 'date' }, pageViews: integer, visits: integer },
        },
      },
      pages: {
        type: 'array',
        items: { type: 'object', required: ['page', 'pageViews'], properties: { page: { type: 'string' }, pageViews: integer } },
      },
      articles: {
        type: 'array',
        description: 'Dix articles les plus consultés ; « Article retiré » si l’article n’est plus publié.',
        items: {
          type: 'object',
          required: ['id', 'title', 'pageViews'],
          properties: { id: uuid, title: { type: 'string' }, pageViews: integer },
        },
      },
    },
  },
  AdminOverview: {
    type: 'object',
    required: ['accounts', 'articles', 'suspended', 'comments', 'unreadMessages', 'media', 'scheduled', 'recent'],
    properties: {
      accounts: {
        type: 'object',
        description: 'Nombre de comptes par rôle.',
        properties: { ADMIN: integer, USER: integer },
      },
      articles: {
        type: 'object',
        description: 'Nombre d’articles par état.',
        properties: { DRAFT: integer, PUBLISHED: integer, SCHEDULED: integer, TRASHED: integer },
      },
      suspended: integer,
      comments: integer,
      unreadMessages: integer,
      media: integer,
      scheduled: {
        type: 'array',
        items: {
          type: 'object',
          required: ['id', 'scheduledAt', 'title'],
          properties: { id: uuid, scheduledAt: dateTime, title: { type: 'string' } },
        },
      },
      recent: { type: 'array', description: 'Six dernières entrées du journal d’activité.', items: { type: 'object' } },
    },
  },
};

/** Champs de pagination ajoutés à chaque liste paginée (voir pageWindow). */
const pageFields = {
  total: { ...integer, description: 'Nombre total d’éléments correspondant aux filtres.' },
  page: { type: 'integer', minimum: 1, description: 'Page réellement servie (ramenée à la dernière page si nécessaire).' },
  limit: { type: 'integer', enum: [10, 20, 50, 100] },
  pages: { ...integer, description: 'Nombre de pages.' },
};

/** Réponse paginée : `{ <liste>: [...], total, page, limit, pages, totals }`. */
export function pagedSchema(listKey: string, totals: string[], item: SchemaObject = { type: 'object' }): SchemaObject {
  return {
    type: 'object',
    required: [listKey, 'total', 'page', 'limit', 'pages', 'totals'],
    properties: {
      [listKey]: { type: 'array', items: item },
      ...pageFields,
      totals: {
        type: 'object',
        description: 'Compteurs par onglet, indépendants des filtres de recherche.',
        properties: Object.fromEntries(totals.map(key => [key, integer])),
      },
    },
  };
}

export const ref = (name: keyof typeof sharedSchemas) => ({ $ref: `#/components/schemas/${name}` });

/** Introduction de la documentation (Markdown rendu par Swagger UI). */
export const apiDescription = `
API REST de ProjetAssos : site associatif (articles, commentaires, médiathèque, parcours GPX, contact)
et son espace d'administration. Toutes les routes métier sont servies sous le préfixe \`/api/v1\`.

Cette documentation n'est disponible qu'en développement local, quand l'API est lancée avec
\`OPENAPI_DOCS=true\`. Elle n'est jamais servie en production.

## Authentification

- **Jeton d'accès** : JWT valable 15 minutes, renvoyé par la connexion, l'inscription et le renouvellement.
  Il se présente dans l'en-tête \`Authorization: Bearer <jeton>\` (bouton **Authorize**, schéma \`bearer\`).
  À chaque requête, la session et le compte sont relus en base : une révocation, une suspension ou un
  changement de rôle prend effet immédiatement, sans attendre l'expiration du jeton.
- **Jeton de renouvellement** : opaque, déposé dans le cookie HttpOnly \`projetassos_refresh\`, limité au chemin
  \`/api/v1/auth\`. \`POST /auth/refresh\` l'échange contre un nouveau jeton d'accès et un nouveau cookie
  (rotation). Réutiliser un jeton déjà consommé révoque toute la session.
- **Sessions** : une session classique dure le temps du navigateur (cookie de session) ; « Rester connecté »
  (\`rememberMe\`) produit un cookie daté de l'échéance de la session. Les durées d'inactivité et maximales
  dépendent du rôle ; \`GET /auth/session\` donne les échéances de la session courante.
- **Google** : connexion et liaison par OAuth (redirection vers Google, puis retour sur \`/auth/google/callback\`).
- **Rôles** : \`USER\` et \`ADMIN\`. Les routes \`/admin/*\` et la gestion des comptes exigent le rôle \`ADMIN\` ;
  les écritures sensibles revérifient le rôle en transaction.

## Protection CSRF

Les requêtes qui modifient l'état (POST, PUT, PATCH, DELETE) passent par \`BrowserOriginGuard\` : un en-tête
\`Origin\` différent du front ou de l'API, ou une requête inter-sites sans \`Origin\`, reçoit **403**. Swagger UI
étant servi par l'API elle-même, ses requêtes portent l'origine de l'API et sont acceptées. Les clients hors
navigateur (Postman, curl) n'envoient pas d'\`Origin\` et sont acceptés.

## Essais depuis Swagger UI

1. Appeler \`POST /auth/login\` avec un compte de développement, puis copier \`accessToken\` dans **Authorize**.
2. Le cookie de renouvellement est déposé par le navigateur : \`POST /auth/refresh\` fonctionne ensuite
   directement depuis Swagger UI. Le cookie étant HttpOnly, il n'est ni visible ni modifiable dans l'interface.
3. Les identifiants saisis dans **Authorize** ne sont pas conservés : ils disparaissent au rechargement.

Limites : le parcours Google (redirections vers Google et retour) ne peut pas être joué depuis Swagger UI ;
les liens reçus par courriel (invitation, réinitialisation) exigent le jeton du courriel.

## Conventions

- **Pagination** : \`page\` (à partir de 1) et \`limit\` (10, 20, 50 ou 100, 20 par défaut). La réponse contient
  la liste, \`total\`, \`page\` (page réellement servie), \`limit\`, \`pages\` et des compteurs \`totals\`.
- **Validation** : les champs inconnus sont refusés ; toute saisie invalide reçoit **400**.
- **Quotas** : chaque adresse IP dispose d'un quota général par minute sur \`/api/v1\` ; la connexion, les mots de
  passe, l'inscription et la mesure d'audience ont des quotas propres. Un dépassement reçoit **429** avec
  l'en-tête \`Retry-After\` (secondes). Les imports de fichiers simultanés sont limités : au-delà, **503**.
- **Erreurs** : corps \`{ statusCode, message }\` (schéma \`ErrorResponse\`).
- **Dates** : ISO 8601 (UTC) ; les échéances de session sont des horodatages en millisecondes.
`.trim();
