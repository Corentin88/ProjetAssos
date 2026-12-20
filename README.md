# ProjetAssos

ProjetAssos est le site web d’une association locale d’Arches, dans les Vosges. Il présente l’association et ses activités, publie des actualités et permet aux membres inscrits de commenter et d’échanger.

Ce document s’adresse aux développeurs qui installent, font évoluer ou maintiennent l’application. Le déploiement, les sauvegardes et la restauration sont décrits dans le [guide d’exploitation](deploy/README.md).

## Sommaire

- [Présentation](#présentation)
- [Stack technique](#stack-technique)
- [Architecture](#architecture)
- [Installation locale](#installation-locale)
- [Développement](#développement)
- [Tests](#tests)
- [Intégration continue](#intégration-continue)
- [Sécurité](#sécurité)
- [Performances](#performances)
- [Production](#production)

## Présentation

### Public concerné

- **Visiteurs** : consultation libre du site public et abonnement à la newsletter sans compte.
- **Membres** : personnes inscrites (compte local ou Google) qui commentent, reçoivent des notifications et accèdent aux contenus réservés.
- **Administrateurs** : bénévoles chargés de la rédaction, de la modération et de la gestion des comptes.

### Principales fonctionnalités

- **Espace public** — accueil avec bannière, présentation de l’association, formulaire de contact, actualités avec recherche, filtres et pagination, lecture des commentaires. Les articles et la page « L’association » sont composés des mêmes blocs : texte, images, carrousels, cartes et randonnées (tracés GPX), PDF, documents bureautiques et vidéos.
- **Newsletter** — abonnement public avec double confirmation par courriel, case facultative à l’inscription, gestion depuis le compte ; les nouvelles publications sont envoyées par Resend Broadcasts, dans un récapitulatif hebdomadaire (par défaut le samedi à 10 h, heure de Paris) ou à chaque première publication, au choix de l’administration.
- **Espace compte** — profil et avatar, commentaires et réponses, notifications, newsletter, gestion des sessions et de la sécurité du compte. Les profils des membres et les téléchargements GPX nécessitent une connexion.
- **Administration** — éditeur d’articles par blocs, publication immédiate ou programmée, corbeille, signature institutionnelle « CAPSC d’Arches », catégories, médiathèque (utilisations de chaque média avec accès direct aux contenus, remplacement d’une image par un nouveau fichier ou par une image déjà présente), éditeur de la page « L’association », textes des pages publiques, comptes, modération des commentaires, messages de contact, newsletter, décorations saisonnières et statistiques d’audience (avec consentement).
- **Application installable (PWA)** — page de secours hors connexion pour les pages publiques et mises à jour proposées à l’utilisateur.

### Vue d’ensemble

L’application est une SPA React qui appelle une API REST NestJS sous `/api/v1`. PostgreSQL stocke les données et les métadonnées des fichiers. Les médias sont stockés dans un volume dédié. Deux workers isolés convertissent les PDF et les documents bureautiques en aperçus. En production, Caddy sert le frontend et relaie l’API sur le même domaine HTTPS.

## Stack technique

Versions relevées dans les `package.json`, les fichiers de verrouillage, les Dockerfiles et les fichiers Compose.

| Domaine | Technologie | Version |
|---|---|---|
| Exécution | Node.js | 22.23.5 (images Docker et CI) |
| Frontend | React, React DOM | 18.3.1 |
| | React Router | 7.18.6 |
| | TypeScript | 5.6.3 |
| | Vite | 6.4.6 |
| | Tailwind CSS (plugin Vite) | 4.3.5 |
| | Leaflet (cartes), ProseMirror (éditeur) | 1.9.4, modules 1.x |
| Backend | NestJS | 12.6.0 |
| | TypeScript | 6.0.3 |
| | Prisma ORM et client | 7.10.1 (adaptateur `@prisma/adapter-pg`) |
| | Sharp (images, WebP) | 0.35.5 |
| | Argon2 (mots de passe) | 0.45.2 |
| | Nodemailer (courriel SMTP) | 10.6.1 |
| Newsletter | API Resend (Broadcasts, contacts, webhooks), appelée sans SDK | service externe |
| Base de données | PostgreSQL | 18 (`postgres:18` en développement, `postgres:18.7-trixie` en production) |
| Conteneurs | Docker Compose | v2, fichiers `compose*.yaml` |
| Reverse proxy | Caddy | 2.11.9 (`caddy:2.11.9-alpine`) |
| Worker PDF | Poppler (`poppler-utils`) | Ubuntu 24.04 |
| Worker documents | LibreOffice (Writer, Calc, Impress), qpdf, Python 3 | Ubuntu 24.04 |
| PWA | Service worker maison (`front/pwa/`) | — |
| API documentée | OpenAPI via `@nestjs/swagger` | 12.1.3 |
| Tests | Vitest (backend et composants React) | 4.1.12 |
| | Testing Library React, jsdom | 16.3.3, 31.0.1 |
| | Playwright, axe-core | 1.65.2, 4.14.1 |
| Qualité | Oxlint (backend), Prettier | 1.94.0, 3.x |
| CI | GitHub Actions | runners `ubuntu-24.04` |

## Architecture

### Composants

| Composant | Dossier | Rôle |
|---|---|---|
| Frontend | `front/` | SPA React servie par Vite en développement et par Caddy en production. Elle n’accède qu’à l’API. |
| Backend | `back/` | API REST NestJS (`/api/v1`), authentification, règles métier, publication programmée, traitement des images, accès aux médias, envoi des courriels et file de la newsletter vers Resend. Seul composant qui écrit dans la base et le stockage. |
| Base de données | — | PostgreSQL 18. Le schéma est géré exclusivement par les migrations Prisma (`back/prisma/migrations/`). |
| Stockage des fichiers | volume Docker | Monté sur `/app/storage` dans le backend : images, avatars, PDF, documents, tracés GPX et déclinaisons WebP. Les fichiers sont toujours servis par l’API après contrôle des droits. |
| Worker PDF | `back/pdf-worker/` | Poppler, convertit les pages PDF en images. |
| Worker documents | `back/document-worker/` | LibreOffice, valide les documents bureautiques et produit leur aperçu PDF. |
| Reverse proxy | `front/Caddyfile` | Production uniquement : HTTPS automatique, fichiers statiques, en-têtes de sécurité, limites de taille des envois, relais de `/api` vers le backend. |

Les workers n’ont **aucune interface réseau** (`network_mode: none`), aucun accès aux médias ni à la base. Le backend leur transmet le fichier par un socket Unix placé dans un volume dédié (`pdf_socket`, `document_worker_socket`), monté en lecture seule côté API. Les workers tournent en lecture seule, sans capacité Linux, avec un `/tmp` privé en mémoire et des limites de processeur, de mémoire et de processus.

### Production

```mermaid
flowchart LR
  nav[Navigateur] -- "HTTPS 443" --> caddy["Caddy<br/>(front)"]
  caddy -- "/api → back:3000<br/>réseau edge" --> back["API NestJS<br/>(back)"]
  back -- "réseau database<br/>(interne)" --> db[(PostgreSQL 18)]
  back --- media[("Volume médias<br/>/app/storage")]
  back -- "socket Unix" --> pdf["pdf-worker<br/>sans réseau"]
  back -- "socket Unix" --> doc["document-worker<br/>sans réseau"]
  migrate["migrate<br/>(ponctuel)"] -- "réseau database" --> db
  back -. "HTTPS sortant" .-> resend["Resend<br/>(SMTP, Broadcasts)"]
  resend -. "webhooks signés" .-> caddy
```

Seul Caddy publie des ports (80 et 443). Le service `migrate` est lancé à la demande et n’est jamais démarré avec la pile.

### Environnements

| | Développement | E2E (recette Playwright) | Production |
|---|---|---|---|
| Fichiers Compose | `compose.yaml` (+ `compose.documents.yaml`) | `compose.production.yaml` + `compose.e2e.yaml` | `compose.production.yaml` (+ `compose.documents.yaml`) |
| Projet Compose | `projetassos` | `projetassos-e2e` | `projetassos-production` |
| Frontend | Vite (rechargement à chaud) sur `http://localhost:5173` | Caddy, image de production, `https://localhost:18443` | Caddy, `https://<domaine>` |
| Backend | `nest start --watch` sur `http://localhost:3000` | Image de production, non publiée | Image de production, non publiée |
| PostgreSQL | `127.0.0.1:5433`, un seul compte | Base `projetassos_e2e`, comptes séparés | Comptes séparés (administration, migration, application) |
| Migrations | Commande manuelle | Service `migrate` | Service `migrate` |
| Courriel | SMTP configuré dans `.env` (facultatif) ; Mailpit facultatif (profil `mail`) | Mailpit isolé, aucun envoi réel | Resend SMTP, TLS exigé |
| Newsletter | Simulée par défaut (`NEWSLETTER_SIMULATION=true`) | Simulée | Resend Broadcasts, désactivée jusqu’à la recette réelle |
| Variables | `.env` | `e2e/.state/e2e.env`, générée aléatoirement | `.env.production` |

En développement, les ports sont publiés sur `127.0.0.1` uniquement. L’environnement E2E réutilise les images et les protections de production, sur un réseau interne sans accès à Internet. Mailpit, les comptes de test, Playwright et le projet `projetassos-e2e` ne sont jamais démarrés sur le serveur de production.

**Capturer les courriels en développement.** Pour ne rien envoyer par le relais réel, démarrer Mailpit avec `docker compose --profile mail up -d mailpit`, régler `SMTP_URL=smtp://mailpit:1025` dans `.env`, puis recréer le backend avec `docker compose up -d back`. Les courriels sont consultables sur <http://127.0.0.1:8025>. Remettre l’ancienne valeur de `SMTP_URL` pour revenir au relais configuré. Ne jamais tester un envoi vers des adresses fictives avec un relais réel : l’API refuse les domaines réservés aux tests (`.test`, `example.com`…) sur un relais qui n’est pas local.

## Installation locale

### Prérequis

- Git.
- Docker avec Docker Compose v2 et les conteneurs Linux. Sous Windows, Docker Desktop (backend WSL 2) convient.
- Node.js 22 et npm sur l’hôte pour les tests, la génération des migrations et Playwright (`e2e/` exige Node.js 22.12 ou plus récent). Sous PowerShell, utiliser `npm.cmd` si la politique d’exécution bloque `npm.ps1`.
- Les scripts d’exploitation de `deploy/` sont des scripts Bash destinés à un hôte Linux.

### Cloner et configurer

```sh
git clone <url-du-depot> ProjetAssos
cd ProjetAssos
git switch develop
```

Copier l’exemple versionné de variables d’environnement, une seule fois, sans écraser un `.env` existant :

```sh
cp .env.example .env              # Linux, macOS, Git Bash
Copy-Item .env.example .env       # PowerShell
```

Renseigner ensuite `.env`. Ce fichier n’est jamais versionné.

| Variable | Usage |
|---|---|
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | Initialisation du volume PostgreSQL de développement (premier démarrage uniquement). |
| `DATABASE_URL` | URL vue depuis l’hôte, sur `127.0.0.1:5433`, cohérente avec les trois variables précédentes. Encoder les caractères spéciaux. Compose la traduit automatiquement pour le conteneur. |
| `AUTH_JWT_SECRET` | Valeur aléatoire privée d’au moins 32 octets (par exemple `openssl rand -hex 32`). |
| `FRONT_ORIGIN`, `API_ORIGIN`, `VITE_API_URL` | Origines locales ; les valeurs par défaut conviennent (`http://localhost:5173`, `http://localhost:3000`, `http://localhost:3000/api/v1`). |
| `SMTP_URL`, `MAIL_FROM` | Facultatifs, nécessaires aux invitations, liens de sécurité, réponses au contact et confirmations de la newsletter. `smtps://` ou `smtp://` avec STARTTLS ; `smtp://mailpit:1025` pour Mailpit. |
| `NEWSLETTER_SIMULATION`, `NEWSLETTER_ENABLED` | Newsletter simulée par défaut en développement, sans aucun appel à Resend. `NEWSLETTER_ENABLED=true` active l’envoi réel et prévaut sur la simulation : à éviter en développement. |
| `RESEND_*`, `NEWSLETTER_FROM_*`, `NEWSLETTER_CAMPAIGN_MAX_AGE_HOURS` | Configuration Resend de la newsletter, inutile en simulation. Voir [deploy/README.md](deploy/README.md). |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Facultatifs. URI de redirection à déclarer : `http://localhost:3000/api/v1/auth/google/callback`. |
| `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_FIRST_NAME`, `BOOTSTRAP_ADMIN_LAST_NAME` | Invitation du premier administrateur. |
| `OPENAPI_DOCS` | `false` par défaut. `true` active la documentation Swagger locale. |

Les variables `POSTGRES_*` n’agissent qu’à la création du volume. Les modifier ensuite ne change pas les identifiants d’une base existante.

### Démarrer avec Docker

Depuis la racine du dépôt :

```sh
docker compose config --quiet
docker compose up -d --wait db
docker compose run --rm --build --no-deps back npm exec -- prisma migrate deploy --config prisma7.config.ts
docker compose up -d --build --wait pdf-worker document-worker back front
```

1. `config --quiet` valide la configuration et les variables obligatoires.
2. Le premier démarrage de `db` initialise la base sur un volume vide.
3. `prisma migrate deploy` applique les migrations versionnées. Sur une base existante, relire au préalable les migrations en attente.
4. Les services applicatifs démarrent. `--wait` attend leurs contrôles de santé.

### Créer le premier administrateur

Sur une base sans administrateur, renseigner SMTP et les trois variables `BOOTSTRAP_ADMIN_*` dans `.env`, puis :

```sh
docker compose run --rm --no-deps back sh -c 'npm run build && npm run bootstrap:admin'
```

La commande envoie une invitation. Le destinataire définit son mot de passe via le lien reçu par courriel.

### Accès

| Service | Adresse |
|---|---|
| Site | <http://localhost:5173> |
| API | <http://localhost:3000/api/v1> |
| Contrôle de santé | <http://localhost:3000/api/v1/health> |
| Swagger (si `OPENAPI_DOCS=true`) | <http://localhost:3000/api/docs> |
| Schéma OpenAPI | `/api/docs/openapi.json` et `/api/docs/openapi.yaml` |
| PostgreSQL | `127.0.0.1:5433` |

La documentation OpenAPI n’est jamais servie lorsque `NODE_ENV=production`, même si la variable est activée. Après avoir modifié `OPENAPI_DOCS`, recréer le backend avec `docker compose up -d back`.

### Arrêter et redémarrer

```sh
docker compose ps                    # état des services
docker compose logs -f back          # journaux d'un service
docker compose stop                  # arrêt, volumes conservés
docker compose up -d --wait          # redémarrage
docker compose up -d --build --wait  # après une modification des dépendances ou d'un Dockerfile
```

`docker compose down` supprime les conteneurs mais conserve les volumes. Ne pas ajouter `--volumes` sans vouloir effacer la base et les médias de développement.

## Développement

### Organisation du dépôt

```text
.
├── front/                 Frontend React
│   ├── src/pages/         Pages publiques, compte et administration
│   ├── src/components/    Composants (admin, auth, content, layout, ui)
│   ├── src/lib/           Logique sans interface (validation, formats, appels API)
│   ├── pwa/               Service worker, page hors connexion et génération du précache
│   ├── test/              Tests de logique (*.test.mjs) et de composants (components/)
│   └── Caddyfile          Configuration Caddy de production
├── back/                  API NestJS
│   ├── src/               Modules auth, users, profiles, content, community, admin, decorations, newsletter, mail, openapi
│   ├── prisma/            Schéma, migrations et privilèges du compte applicatif
│   ├── prisma/operations/ Opérations de données manuelles, jamais appliquées par les migrations
│   ├── test/              Tests HTTP simulés et suites PostgreSQL (*.e2e-spec.ts)
│   ├── pdf-worker/        Worker Poppler
│   └── document-worker/   Worker LibreOffice
├── e2e/                   Recette Playwright isolée (scripts, seed, tests)
├── deploy/                Exploitation : initialisation PostgreSQL, sauvegarde, restauration
├── .github/               Workflow CI et scripts associés
├── compose.yaml           Développement
├── compose.documents.yaml Worker documents, partagé
├── compose.production.yaml
└── compose.e2e.yaml       Surcouche E2E
```

### Commandes principales

Chaque dossier (`front/`, `back/`, `e2e/`) possède son propre `package.json` et son fichier de verrouillage. Les commandes s’exécutent depuis la racine avec `npm --prefix <dossier>`.

| Commande | Effet |
|---|---|
| `npm --prefix front run dev` | Vite hors Docker (service `front` arrêté) |
| `npm --prefix front run build` | Typage et build de production |
| `npm --prefix front run typecheck` | Vérification TypeScript |
| `npm --prefix back run build` | Génération du client Prisma et compilation |
| `npm --prefix back run start:dev` | API avec rechargement hors Docker (service `back` arrêté) |
| `npm --prefix back run lint` | Oxlint avec analyse de types |
| `npm --prefix back run format` | Prettier sur `src/` et `test/` |
| `npm --prefix back run prisma:generate` | Génération du client Prisma |
| `npm --prefix back run prisma:drift` | Écart entre la base et le schéma |

Commandes de maintenance du backend, à lancer après compilation (`npm run build` en développement, image de production en exploitation) :

| Commande | Effet |
|---|---|
| `npm run bootstrap:admin` | Invitation du premier administrateur |
| `npm run media:reconcile` | Concordance base et fichiers, en lecture seule |
| `npm run media:variants` | Inventaire des déclinaisons WebP (`-- --generate --limit=N` pour en générer, `-- --purge` pour retirer les orphelines) |

### Rechargement à chaud

- **Frontend** : `front/src`, `front/public` et `front/index.html` sont montés en lecture seule. Vite recharge le navigateur à chaque modification. Le polling est activé pour Docker Desktop sous Windows. Une modification de `package.json`, `vite.config.ts` ou des fichiers `pwa/` nécessite `docker compose up -d --build front`.
- **Backend** : `back/src` est monté en lecture seule. `nest start --watch` recompile et redémarre l’API. Une modification de `package.json` ou de `prisma/` nécessite une reconstruction de l’image.

### Migrations

Le schéma de référence est [back/prisma/schema.prisma](back/prisma/schema.prisma). Toute modification de structure passe par une migration versionnée, générée depuis l’hôte avec la `DATABASE_URL` de `.env` :

```sh
cd back
npm exec -- prisma migrate dev --config prisma7.config.ts --name description_courte
```

Relire le SQL généré dans `back/prisma/migrations/`, reconstruire le backend, puis vérifier l’absence d’écart avec `npm --prefix back run prisma:drift`. Ne jamais modifier une migration déjà fusionnée dans `develop`. En production, les migrations sont appliquées uniquement par le service `migrate`, qui réapplique ensuite [app-privileges.sql](back/prisma/app-privileges.sql).

### Dépendances

- Installer avec `npm ci` pour respecter les fichiers de verrouillage. Ajouter une dépendance dans le dossier concerné uniquement, puis reconstruire l’image correspondante.
- Préférer les modules officiels NestJS et les API natives avant toute nouvelle dépendance.
- Le backend est un projet ESM : les imports relatifs se terminent par `.js`.
- La CI exécute `npm audit --audit-level=high` sur le frontend et le backend.

### GitFlow et pull requests

- `main` : version stable. `develop` : intégration.
- Les branches de travail partent de `develop` : `feature/*` pour une fonctionnalité, et des préfixes explicites pour les autres travaux (`docs/*`, `perf/*`…).

```sh
git switch develop
git pull --ff-only
git switch -c feature/ma-fonctionnalite
```

Déroulement d’une PR :

1. Pousser la branche et ouvrir une PR vers `develop`.
2. Attendre les cinq contrôles requis de la CI (voir [Intégration continue](#intégration-continue)).
3. Relire et fusionner dans `develop`. La fusion de `develop` vers `main` se fait aussi par PR.

Les messages de commit suivent la forme `type(portée): description` (`feat`, `fix`, `perf`, `test`, `docs`…).

## Tests

### Préparation

Depuis la racine, installer les dépendances sur l’hôte et générer le client Prisma :

```sh
npm --prefix front ci
npm --prefix back ci
npm --prefix back run prisma:generate
```

### Niveaux de tests

| Niveau | Emplacement | Commande |
|---|---|---|
| Unitaires backend | `back/src/**/*.spec.ts` | `npm --prefix back test` |
| Couverture backend | — | `npm --prefix back run test:cov` |
| HTTP simulés (API complète, base simulée) | `back/test/*.e2e-spec.ts` | `npm --prefix back run test:e2e` |
| PostgreSQL réel | `back/test/*-postgres.e2e-spec.ts` | voir ci-dessous |
| Logique frontend (`node --test`) | `front/test/*.test.mjs` | `npm --prefix front test` |
| Composants React (Vitest, jsdom) | `front/test/components/` | `npm --prefix front run test:components` |
| Typage des tests frontend | — | `npm --prefix front run typecheck:tests` |
| Workers | `back/pdf-worker/smoke.mjs`, `back/document-worker/smoke.py` | CI, job smoke de production |
| Scripts de sauvegarde et restauration | `deploy/tests/backup-restore.test.sh` | `bash deploy/tests/backup-restore.test.sh` (Linux) |
| Navigateur (Playwright) | `e2e/tests/` | voir ci-dessous |

`npm --prefix back run test:e2e` exécute les suites HTTP simulées. Les seize suites PostgreSQL du même dossier sont ignorées sans variable de base dédiée.

Les tests n’envoient jamais de courriel réel : sous Vitest, le service de courriel n’accepte qu’un relais local et le fournisseur Resend refuse tout appel à `resend.com`. Les mots de passe, clés et secrets des tests sont générés à l’exécution (`randomBytes`), jamais écrits dans le dépôt.

### Suites PostgreSQL réel

Chaque suite lit sa propre URL `PROJETASSOS_<SUITE>_TEST_DATABASE_URL`, refuse toute autre base et écrit des données : elle ne doit jamais viser la base de développement. La procédure de référence est [.github/ci/postgres.sh](.github/ci/postgres.sh) : elle crée une base jetable par suite sur un conteneur PostgreSQL temporaire (`POSTGRES_DB=projetassos_ci`), applique les migrations et les privilèges comme en production, contrôle les droits du compte applicatif puis lance les suites.

Pour la reproduire localement (Linux ou Git Bash), démarrer un conteneur temporaire comme dans le job « PostgreSQL réel » de [ci.yml](.github/workflows/ci.yml), avec un stockage `tmpfs` et des mots de passe générés pour l’occasion, puis lancer `bash .github/ci/postgres.sh <conteneur> <port>`. Supprimer ce conteneur temporaire à la fin.

### Recette Playwright isolée

La recette tourne dans un projet Compose distinct, `projetassos-e2e`, qui reprend les images de production. Il n’utilise ni la base ni les médias de développement. Le script [e2e/scripts/env.mjs](e2e/scripts/env.mjs) refuse tout autre projet Compose et tout moteur Docker distant. Les identifiants sont générés aléatoirement dans `e2e/.state/e2e.env`, non versionné. Le backend n’a aucun accès à Internet et Mailpit capture tous les courriels.

```sh
cd e2e
npm ci
npm run browsers:install          # Chromium ; browsers:install:all pour Firefox et WebKit
npm run env:up                    # construction des images, migrations, démarrage
npm test                          # seed déterministe puis toute la recette
```

| Commande | Effet |
|---|---|
| `npm run env:up` | Construit et démarre l’environnement |
| `npm run env:seed` | Remet les données de recette à zéro |
| `npm test` | Seed puis tous les projets Playwright |
| `npm run test:only -- <args>` | Tests sans nouveau seed |
| `npm run test:smoke` | Contrôle d’infrastructure, Chromium |
| `npm run test:functional` | Parcours fonctionnels, bureau et mobile |
| `npm run test:a11y` | Accessibilité (axe-core) |
| `npm run test:pwa` | Service worker et mode hors connexion |
| `npm run test:browsers` | Firefox et WebKit |
| `npm run report` | Ouvre le dernier rapport HTML |
| `npm run env:status`, `npm run env:logs` | État et journaux |
| `npm run env:stop` | Arrêt, volumes conservés |
| `npm run env:reset` | Suppression des volumes E2E, reconstruction d’une base vierge et seed |
| `npm run env:clean` | Suppression des conteneurs, volumes et images du seul projet E2E |
| `npm run env:mail-preview` | Dépose un exemplaire de chaque courriel dans le Mailpit de recette, pour contrôle visuel (dont les récapitulatifs d’un et de plusieurs articles, avec et sans images) |

Le site de recette est servi sur `https://localhost:18443` avec un certificat local de Caddy, et Mailpit sur `http://127.0.0.1:18025`. La newsletter y est simulée. Les tests s’exécutent séquentiellement, avec un seul worker, pour respecter les quotas de requêtes de l’API.

## Intégration continue

Le [workflow CI](.github/workflows/ci.yml) s’exécute sur chaque push de branche, sur les PR vers `develop` ou `main` et sur lancement manuel. Lorsqu’une PR est déjà ouverte, le push de sa branche est dédoublonné : seul le run de la PR exécute les contrôles. Les jobs lancés par un push portent le suffixe « (branche) ».

Les cinq contrôles requis sur une PR :

| Contrôle | Contenu |
|---|---|
| **Frontend** | Typage, build, tests de logique, typage et exécution des tests de composants avec couverture, audit npm |
| **Backend** | Validation du schéma Prisma, typage, Oxlint, build, tests unitaires, tests HTTP simulés, refus des tests ignorés, audit npm |
| **PostgreSQL réel** | Seize bases jetables migrées avec les comptes de production, contrôle des privilèges, suites PostgreSQL |
| **Couverture backend** | Fusion des couvertures unitaires, simulées et PostgreSQL, bilan dans le résumé GitHub |
| **Docker production** | Synthèse des jobs « Docker production · smoke » et « Docker production · Playwright 1/3, 2/3, 3/3 » |

Le job **smoke** vérifie les scripts de sauvegarde et de restauration (ShellCheck et garde-fous), construit les images de production, démarre la pile sans port publié, applique les migrations, contrôle les sondes de santé et exécute une conversion réelle avec chaque worker.

Les **trois tranches Playwright** démarrent chacune l’environnement E2E isolé et exécutent un tiers de la recette (`npm test -- --shard=N/3`). Leur union couvre tous les projets : Chromium fonctionnel et accessibilité, mobile, PWA, Firefox et WebKit. Une tranche en échec n’interrompt pas les autres.

Les rapports de tests, la couverture et les diagnostics d’échec sont disponibles pendant sept jours dans la section **Artifacts** du run.

## Sécurité

Résumé des mécanismes implémentés.

- **Authentification** — compte local (mot de passe de 12 à 128 caractères, haché avec Argon2) ou Google. Les invitations, réinitialisations de mot de passe, changements d’adresse et confirmations d’abonnement à la newsletter passent par des liens à usage unique envoyés par courriel.
- **Jetons** — un jeton d’accès JWT valable **15 minutes**, conservé en mémoire par le frontend, et un jeton de renouvellement opaque à usage unique dans un cookie. Toute réutilisation d’un jeton déjà consommé révoque la session.
- **Sessions** — enregistrées en base, consultables et révocables depuis le compte. Durées maximales :

  | Rôle | Session classique | « Rester connecté » |
  |---|---|---|
  | Membre | 24 h, 2 h d’inactivité | 30 jours, 7 jours d’inactivité |
  | Administrateur | 8 h, 1 h d’inactivité | 24 h, 1 h d’inactivité |

- **Cookies et CSRF** — cookie `HttpOnly`, `SameSite=Lax`, `Secure` en HTTPS, limité au chemin `/api/v1/auth`. Les écritures des contrôleurs utilisés par le navigateur (authentification, administration, compte, commentaires, contact, newsletter…) refusent toute origine autre que celles du site. Les écritures authentifiées exigent en outre le jeton d’accès dans l’en-tête `Authorization`.
- **Google OAuth** — facultatif, activé seulement si les identifiants sont fournis. L’état du parcours est conservé dans un cookie temporaire de 10 minutes.
- **Rôles** — `USER` et `ADMIN`. Les routes d’administration combinent authentification, contrôle d’origine et contrôle du rôle.
- **Limitation des requêtes** — quotas en mémoire par adresse IP : 180 requêtes par 10 secondes pour l’API, quota séparé pour la lecture des médias, quotas renforcés pour l’authentification, l’inscription et la newsletter (5 demandes par minute et par IP, 60 au total). Derrière Caddy, l’API ne fait confiance qu’à l’IP du proxy.
- **Workers isolés** — aucun réseau, aucun accès aux médias, à la base ou aux secrets. Système de fichiers en lecture seule et ressources limitées.
- **Médias** — fichiers servis uniquement par l’API, après contrôle des droits (GPX et profils réservés aux comptes connectés). Formats et contenus validés à l’import, refus des liens symboliques, tailles d’envoi bornées par Caddy et par l’API. Les documents ne font l’objet d’aucune analyse antivirus.
- **En-têtes HTTP** — Caddy applique CSP, HSTS, `X-Frame-Options` et `X-Content-Type-Options`.
- **Newsletter** — double confirmation, réponse publique identique quel que soit l’état de l’adresse, webhooks Resend vérifiés par signature (format Svix, 5 minutes de tolérance, identifiants déjà reçus ignorés), aucune annonce ni aucun récapitulatif envoyé deux fois ou de façon rétroactive.
- **Courriels** — gabarit HTML commun sans script, pixel de suivi ni pièce jointe ; adresses des domaines réservés aux tests jamais confiées à un relais réel.
- **Base de données** — en production, l’API utilise un compte sans droit de modifier la structure. Les migrations utilisent un compte distinct.
- **Secrets** — uniquement dans `.env` (développement) ou `.env.production` (mode `0600`), exclus de Git. La CI génère des identifiants temporaires masqués dans les journaux ; les tests génèrent les leurs à l’exécution. La détection de secrets n’est ni désactivée ni contournée par des exclusions de fichiers de test.

## Performances

Optimisations en place :

- **Pagination et recherche côté serveur** pour les actualités et les listes d’administration (listes d’administration : 20 éléments par défaut, 100 au maximum).
- **API publique découpée** : identité du site, page d’accueil, liste et détail des articles sont chargés séparément, avec ETag et revalidation (`Cache-Control: no-cache`).
- **Images** : déclinaisons WebP en 360, 768 et 1200 px générées à la demande puis conservées. Elles sont exclues des sauvegardes et régénérées au besoin.
- **Chargement différé** des pages par route, de l’administration, de l’éditeur et de Leaflet.
- **Cache** : fichiers versionnés de `/assets` servis avec `immutable` pendant un an, compression zstd ou gzip par Caddy.
- **PWA** : précache des seuls fichiers statiques publics. Les modules d’administration ne sont mis en cache que pour les administrateurs. Aucune réponse de l’API n’est mise en cache.
- **Images Docker** : constructions en plusieurs étapes, dépendances de production uniquement, npm retiré des images d’exécution.

Les mesures réalisées en local donnent une indication. Elles ne garantissent pas les performances sur l’hébergement définitif.

## Production

Le [guide d’exploitation](deploy/README.md) décrit l’architecture de production, la configuration, le premier déploiement, les mises à jour, les sauvegardes, la restauration et la configuration restant à réaliser.
