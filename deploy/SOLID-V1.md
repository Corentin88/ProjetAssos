# ProjetAssos V1 — Architecture, maintenabilité et règles de développement

Ce document clôt la phase SOLID. Il sert de guide de relecture du code et de base au futur support pédagogique. Il complète [SECURITE-V1.md](SECURITE-V1.md) (sécurité) et [ACID-V1.md](ACID-V1.md) (transactions et fichiers).

## Cartographie des responsabilités

### Backend (NestJS, `back/src`)

| Module | Rôle | Fichiers principaux |
|---|---|---|
| `RuntimeModule` (global) | Configuration lue une fois au démarrage | `config/runtime.module.ts` |
| `PrismaModule` (global) | Accès PostgreSQL ; registre des verrous consultatifs | `prisma/prisma.module.ts`, `prisma/advisory-locks.ts` |
| `AuthModule` | Module central de fait : sessions, connexion locale et Google, comptes (`AccountsService`, rangé dans `users/`), courriels (`AccountLinksService`), purges planifiées (`AuthRetentionService`), guards | `auth/*`, `users/accounts.service.ts` |
| `UsersModule`, `ProfilesModule` | Contrôleurs des comptes et des profils | `users/users.module.ts`, `profiles/*` |
| `ContentModule` | Articles et versions, médias, GPX, PDF, classements, instantané public | `content/*` |
| `CommunityModule` | Commentaires, notifications, contact, page Association, bandeau d’accueil | `community/*` |
| `AdminModule` | Tableau de bord, journal, fréquentation | `admin/*` |
| `PublicContentCacheModule` (global) | Cache de 5 s de l’instantané public, invalidé par les écritures d’administration | `content/public-content-cache.ts` |

Services transverses sans module dédié :
- `storage-paths.ts` : zones de fichiers, motifs, résolution des chemins ;
- `stored-file.ts` : lecture sûre et écriture durable ;
- `content/media-reconcile.ts` : concordance base/volume.

Frontières connues, conservées en V1 :
- `AuthModule` héberge aussi les comptes et la purge de données qui ne relèvent pas de l’authentification ;
- certains fichiers regroupent contrôleur, service et DTO d’une même fonctionnalité (`community/*.ts`, `content/content.module.ts`).

### Frontend (React, `front/src`)

| Dossier | Rôle |
|---|---|
| `lib/auth.ts` | Session (jeton d’accès en mémoire, rafraîchissement par cookie), `protectedRequest`, coordination des onglets |
| `lib/contentStore.ts` | Magasin des contenus reçus de l’API (`publicContent`, `useDb`, `useDbVersion`, `setContent`) ; aucune donnée fictive |
| `lib/content.ts` | Chargement de l’instantané public ou d’administration |
| `lib/selectors.ts` | Lectures dérivées : articles publiés, recherche, médias, libellés |
| `lib/admin.ts` | Appels d’administration (comptes, messages de contact), libellés du journal |
| `lib/community.ts` | Commentaires, notifications, association, contact public |
| `lib/traffic.ts` | Consentement et mesure d’audience |
| `pages/`, `components/` | Écrans public, compte et administration ; composants partagés (`components/ui`) |

## Corrections de la phase SOLID

| Constat | Statut | Correction |
|---|---|---|
| SOLID-001 Restes de la maquette | Corrigé | `lib/db.ts` remplacé par `lib/contentStore.ts` ; dossier `data/` (6 fichiers de données fictives) supprimé ; sélecteurs morts et replis sur les données fictives retirés ; appel `anonymizeDemoComments` retiré. `newBlockId` déplacé dans `lib/blockId.ts`, `AVATAR_COLORS` dans `components/ui/misc.tsx`, `fullName` dans `lib/format.ts`. Les motifs de modération restaient déjà dans `lib/community.ts` (`moderationReasons`) |
| SOLID-002 Verrous consultatifs | Corrigé | Registre `prisma/advisory-locks.ts` ; collisions fortuites supprimées : catégories (`8476106`) et étiquettes (`8476107`) séparées de la page Association et du bandeau. Partage volontaire bandeau/carrousel conservé. Test interdisant tout identifiant écrit en dur |
| SOLID-003 Chemins de stockage | Corrigé | Module `storage-paths.ts` utilisé par les médias, les GPX, les avatars, le contrôle au démarrage et la concordance ; motifs identiques à ceux des fichiers existants |
| SOLID-004 Compensation fichier/SQL recopiée | Reporté | Voir « Constats reportés » |
| SOLID-005 Booléens positionnels | Reporté | Contrats conservés |
| SOLID-006 Logique de classement dans le contrôleur | Corrigé | `ClassificationService` ; le contrôleur valide et délègue. Contrats HTTP et codes inchangés |
| SOLID-007 Frontières des modules | Documenté | Section « Cartographie » |
| SOLID-008 Composants d’administration monolithiques | Reporté | — |
| SOLID-009 Appels API dispersés | Corrigé | Comptes et messages de contact regroupés dans `lib/admin.ts` ; méthodes, URL, corps et délais identiques |
| SOLID-010 Contrat d’API bilingue | Documenté | Glossaire ci-dessous |
| SOLID-011 Tests sans socle commun | Corrigé (partiellement) | `test/support/runtime-config.ts` (configuration typée) et `test/support/sessions.ts` ; trois suites simulent désormais `stored-file` au lieu de `node:fs/promises` |
| SOLID-012 Pas de tests front automatisés | Reporté | Voir ci-dessous |

## Constats reportés

- **SOLID-004** : la compensation « fichier écrit, transaction, puis suppression si aucune ligne ne le référence » existe en trois variantes (`MediaService.storeContent`, `TrailsService.upload`, `ProfilesService.upload`). Avant de la factoriser, ajouter le test manquant : panne SQL pendant l’import d’un avatar (aucune ligne `media`, aucun fichier restant, avatar précédent intact).
- **SOLID-005** : les booléens `admin` des fonctions de présentation restent positionnels. Les tests de vue publique protègent contre une inversion.
- **SOLID-008** : `ArticlesAdmin`, `CommentairesAdmin` et `UtilisateurDetail` restent en un seul composant. Découpage conseillé en V2 : extraire chaque boîte de dialogue avec son état.
- **SOLID-012** : tests automatisés souhaités côté front (Vitest), par ordre de valeur :
  1. `protectedRequest` : une écriture n’est jamais rejouée après un 401 ; une lecture l’est une seule fois ;
  2. coordination des onglets (`locked`), changement de compte (`requireSameAccount`) ;
  3. consentement : aucun envoi avant accord ni après retrait, durée de 180 jours ;
  4. recherche et pagination (`searchArticles`) ;
  5. avertissement GPX selon les métadonnées.

## Commentaires pédagogiques ajoutés

| Fichier | Élément | Ce que le commentaire explique |
|---|---|---|
| `auth/session.service.ts` | `lockUser` | Point de sérialisation d’un compte ; relecture après verrou |
| | `assertLive` | Pourquoi le JWT ne suffit pas : révocation et changement de rôle immédiats |
| | `rotate` | Lecture hors verrou pour trouver le compte, décision sur la relecture |
| | `revoke` | Pourquoi les jetons consommés ne sont pas modifiés (détection de réutilisation) |
| `users/accounts.service.ts` | `consume` | Relecture sous verrou ; jeton consommé avant l’action, rendu par rollback |
| | `serializeAdminChanges` | Rétrogradations croisées, trigger en dernier rempart, ordre des verrous |
| `content/articles.service.ts` | `change` | Ordre administrateur puis article ; verrouiller avant de lire ; SKIP LOCKED de l’ordonnanceur |
| | `promote` | Permutation des versions et contrainte différée au commit |
| `content/trails.ts` | `blockPreview` | Référence GPX en JSON protégée par `FOR KEY SHARE` |
| `content/media.service.ts` | `delete` | Comptage après verrou ; fichiers supprimés après commit |
| `community/contact.ts` | `reply` | Idempotence par `operationId`, intention avant SMTP, index unique, `Message-Id` |
| `content/ign-altimetry.ts` | `lookupElevations`, `mergeElevations` | Échantillonnage, cadence IGN, hors couverture, interpolation par distance |
| `content/gpx-details.ts` | `describeGpx` | Seuil d’hystérésis de 3 m contre le bruit GPS |
| `content/pdf-wire.ts` | `frame` | Format de la trame de 12 octets |
| `content/pdf-render.ts` | `request` | `O_NOFOLLOW`, `O_NONBLOCK`, échéance globale |
| `auth/google.service.ts` | `start` | Rôles de `state`, PKCE et `nonce` |
| `auth/request-limit.ts` | `RequestLimit` | Fenêtres fixes, plafond d’adresses, portée par instance |
| `content/map-blocks.ts` | `storedMapBlock` | Reconnaissance des blocs carte et randonnée |
| `prisma/advisory-locks.ts` | registre | Invariant de chaque verrou, règles d’ordre |
| `storage-paths.ts` | module | Clés stockées, motifs, compatibilité des fichiers existants |
| `front/src/lib/auth.ts` | `activeToken` | Marge de 10 s, refus d’un changement de compte |
| `front/src/lib/traffic.ts` | `startVisit` | Visite de 30 min, onglets, horloge, consentement |
| `front/src/lib/admin.ts` | appels d’administration | Non-rejeu, `currentRole`, idempotence des réponses |

## Glossaire de l’API

L’interface emploie des noms français, la base et la majorité de l’API des noms anglais. Les conversions se font dans `front/src/lib/` (par exemple `mapProfile`, `accountDisplay`). Les champs ci-dessous ne doivent pas être renommés : ce sont des contrats existants.

| Domaine | Champ côté API | Sens | Côté interface |
|---|---|---|---|
| Comptes | `firstName`, `lastName`, `email` | Identité | `prenom`, `nom`, `email` |
| | `role` `USER` / `ADMIN` | Rôle | `utilisateur` / `administrateur` |
| | `status` `ACTIVE` / `SUSPENDED` | Statut | `actif` / `suspendu` |
| Articles (`ArticleDto`) | `titre`, `blocks`, `categorieIds`, `tagIds`, `coverMediaId` | Contenu d’une version | identiques |
| Statut d’article | `DRAFT`, `SCHEDULED`, `PUBLISHED`, `TRASHED` | Cycle de vie | `brouillon`, `programme`, `publie`, `corbeille` |
| Versions | `WORKING` / `PUBLISHED` | Version de travail / publique | — |
| Blocs | `titre`, `sous-titre`, `paragraphe`, `image`, `carrousel`, `pdf`, `video`, `liste`, `lien`, `citation`, `randonnee`, `localisation` | Types saisis | identiques ; enum SQL `HEADING`, `SUBHEADING`, `PARAGRAPH`, `IMAGE`, `CAROUSEL`, `PDF`, `YOUTUBE`, `LIST`, `LINK`, `QUOTE` (carte et randonnée : `PARAGRAPH` + `data.kind`) |
| Commentaires | `contenu`, `parentId` | Texte, réponse à un commentaire racine | identiques |
| Modération | `motif` (`SPAM`, `INAPPROPRIATE`, `OFF_TOPIC`, `ILLEGAL`, `OTHER`), `precision` | Motif obligatoire, précision si « Autre » | libellés de `moderationReasons` |
| Médias | `nom`, `alt`, `decorative` | Nom, texte alternatif, image décorative | identiques |
| Contact | `prenom`, `nom`, `email`, `sujet`, `message`, `consentement`, `site_web` (piège à robots) | Formulaire public | identiques |
| Réponse au contact | `operationId`, `status` `PENDING` / `SENT` / `FAILED` / `UNCERTAIN` | Idempotence et suivi SMTP | — |

## Ajouter un type de bloc d’article

1. **Base** : nouvelle migration `ALTER TYPE block_type ADD VALUE '…'`, seule dans sa migration (la valeur n’est utilisable qu’après le commit). Si le bloc référence un média, adapter `article_blocks_media_coherent` et ajouter un trigger `verifier_type_media`.
2. **Schéma Prisma** : enum `BlockType`, puis `npm run prisma:generate` et `npm run prisma:drift` sur une base de recette.
3. **API** : `content/content.dto.ts` (`blockTypes`, champs de `BlockDto`), `content/articles.service.ts` (`versionData`, `validateVersion`, `presentBlocks`, `verifyMedia` si un média est utilisé).
4. **Interface** : `front/src/types.ts` (`BlockType`), `components/admin/BlockEditor.tsx` (saisie), `pages/admin/ArticleEditor.tsx` (palette), `components/content/BlockRenderer.tsx` (rendu), `lib/selectors.ts` (`articleText`, si le bloc contient du texte recherchable).
5. **Tests** : enregistrement, publication, vue publique sans champ d’administration, recherche.

Un bloc sans nouvelle colonne ni contrainte peut aussi suivre le modèle carte et randonnée (`PARAGRAPH` + `data.kind`), sans migration ; il faut alors filtrer sur `data.kind` partout où le bloc est lu.

## Verrous consultatifs : règles

- Tous les identifiants sont dans `back/src/prisma/advisory-locks.ts`. Un test échoue si `pg_advisory_xact_lock` apparaît ailleurs.
- Un identifiant protège un seul invariant. Un partage n’est permis que s’il est voulu et commenté. Seul cas actuel : `homeBanner`, partagé par le bandeau et la durée du carrousel, qui écrivent la même ligne.
- Ordre de prise : verrou de l’acteur (`lockUser` / `lockAdmin`), puis verrou consultatif, puis verrous de lignes. Ne jamais prendre un verrou consultatif après un verrou de ligne d’un autre domaine.
- Préférer un verrou de ligne (`FOR UPDATE`) quand une ligne existe déjà. Le verrou consultatif sert aux invariants sans ligne commune (unicité insensible à la casse, sélection globale).

## Stockage : règles d’évolution

- Une nouvelle zone ou un nouveau format se déclare dans `back/src/storage-paths.ts` uniquement. Le démarrage et `media-reconcile` le prennent alors en compte.
- Ne jamais élargir ni restreindre un motif existant sans vérifier les fichiers déjà présents (`media-reconcile` sur une copie).
- Toute écriture passe par `writeStoredFileDurably`, toute lecture par `readStoredFile` / `openStoredFile`.
- Une nouvelle écriture de fichier suit l’ordre décrit dans [ACID-V1.md](ACID-V1.md) : fichier durable, puis transaction, puis compensation seulement si aucune ligne ne référence le fichier.

## Règles de commentaires

- Commenter le **pourquoi** : invariant protégé, ordre obligatoire, concurrence évitée, piège d’une solution plus simple.
- Ne pas commenter ce que le nom d’une fonction dit déjà, ni chaque instruction.
- Un commentaire est faux dès que le code change : le relire à chaque modification de la fonction.
- Préférer un commentaire court près du code délicat à une longue documentation séparée ; renvoyer à ce document pour les règles générales.
- Écrire en français, comme le reste du projet.

## Tests de la phase SOLID

- Unitaires : registre des verrous (identifiants uniques, aucun nombre en dur), cohérence des chemins de stockage (zones, motifs, refus des traversées, concordance alignée sur l’API).
- PostgreSQL isolé, compte restreint : catégories et étiquettes non bloquées par les verrous de l’association et du bandeau ; durée du carrousel toujours sérialisée avec le bandeau ; créations simultanées d’un même libellé ; suppressions simultanées d’une catégorie.
- Recette navigateur sur pile isolée : en plus des parcours publics, du consentement, des cartes, de YouTube et de l’administration :
  - API de contenus indisponible : état explicite, aucun contenu fictif ;
  - messages : tout marquer comme lu, suppression ;
  - suspension et réactivation d’un compte ;
  - suppression de compte avec commentaire conservé et anonymisé.
