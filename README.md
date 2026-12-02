# ProjetAssos

ProjetAssos est le site d’une association locale d’Arches, dans les Vosges. Il présente ses activités, publie ses actualités et permet aux membres de participer aux discussions.

## Les trois espaces

- **Public** — accueil, association, contact, actualités avec recherche et filtres, lecture des commentaires. Les articles peuvent présenter des randonnées, des cartes, des carrousels, des PDF et des vidéos.
- **Compte** — profil et avatar, commentaires et réponses, notifications, sessions et sécurité du compte. Les profils des membres et les téléchargements GPX nécessitent une connexion.
- **Administration** — édition par blocs, publication immédiate ou programmée et corbeille. Gestion des catégories, des médias, des comptes, des commentaires, des messages et des statistiques.

## Architecture

- `front/` — React 18, TypeScript, Vite 6, Tailwind CSS 4 et React Router. L’interface appelle l’API REST sous `/api/v1`.
- `back/` — NestJS 12, TypeScript et Prisma 7. PostgreSQL 18 stocke les données et métadonnées. Un volume distinct conserve les médias et les avatars.
- `back/pdf-worker/` — service Poppler isolé, relié à l’API par un socket Unix. Il convertit les pages PDF en images.
- En production, Caddy sert le frontend et relaie les appels à l’API sur le même domaine.

## Prérequis

- Docker avec Docker Compose et prise en charge des conteneurs Linux. Sous Windows, Docker Desktop convient.
- Node.js 22 et npm pour exécuter les tests et les commandes de développement sur l’hôte. Sous PowerShell, utiliser `npm.cmd` si la politique d’exécution bloque `npm.ps1`.

## Configuration locale

À la première installation, copier [`.env.example`](.env.example) en `.env` à la racine. Conserver le fichier existant lors d’une reprise.

- Renseigner `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` et une `DATABASE_URL` cohérente, sur `127.0.0.1:5433` côté hôte. Encoder les caractères spéciaux des identifiants dans l’URL. Compose traduit cette adresse pour le conteneur.
- Choisir un `AUTH_JWT_SECRET` aléatoire d’au moins 32 octets.
- Pour les invitations, liens de sécurité et réponses au contact, renseigner `SMTP_URL` et `MAIL_FROM`.
- La connexion Google est facultative. Pour l’activer, renseigner `GOOGLE_CLIENT_ID` et `GOOGLE_CLIENT_SECRET` et déclarer `http://localhost:3000/api/v1/auth/google/callback` avec les origines locales par défaut.

## Démarrer avec Docker Compose

Depuis la racine, valider la configuration puis démarrer PostgreSQL. Le premier démarrage sur un volume vide initialise la base. Prisma applique ensuite les migrations versionnées.

```sh
docker compose config --quiet
docker compose up -d --wait db
docker compose run --rm --build --no-deps back npm exec -- prisma migrate deploy --config prisma7.config.ts
docker compose up -d --build --wait pdf-worker back front
```

Sur une base existante, vérifier la cible et relire les migrations en attente avant de les appliquer. Les réglages `POSTGRES_*` initialisent un volume vide. Un changement de ces variables seul laisse les identifiants du volume existant inchangés.

Le site est servi sur <http://localhost:5173>. L’API est accessible sur <http://localhost:3000/api/v1/health> pour le contrôle de santé. `docker compose ps` affiche l’état des services. `docker compose stop` les arrête en conservant les volumes.

### Inviter le premier administrateur

Sur une base sans compte administrateur, renseigner SMTP dans `.env` ainsi que `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_FIRST_NAME` et `BOOTSTRAP_ADMIN_LAST_NAME`. Lancer la commande suivante depuis la racine. Le destinataire définit son mot de passe via le lien reçu.

```sh
docker compose run --rm --no-deps back sh -c 'npm run build && npm run bootstrap:admin'
```

## Tests

Depuis la racine, installer les dépendances sur l’hôte et générer le client Prisma avant de lancer les tests.

```sh
npm --prefix front ci
npm --prefix back ci
npm --prefix back run prisma:generate
npm --prefix front run typecheck
npm --prefix back test
npm --prefix back run test:e2e
```

Les E2E simulées s’exécutent sans PostgreSQL. Les sept suites PostgreSQL de `back/test/` sont conditionnelles et requièrent des bases de recette isolées et migrées. Leurs scénarios écrivent des données, donc les bases de développement et de production doivent rester hors de ces scénarios. La couverture des tests unitaires est disponible via `npm --prefix back run test:cov`.

## Intégration continue

Le [workflow CI](.github/workflows/ci.yml) s’exécute sur les pushes de branches, les PR vers `develop` ou `main` et les lancements manuels. Lorsqu’une branche de travail a déjà une PR ouverte vers `develop` ou `main`, la mise à jour de la PR déclenche les contrôles.

La CI vérifie les builds, le typage, Oxlint, les audits npm et les tests backend, dont les sept suites sur PostgreSQL temporaire. Elle construit et démarre les images de production sur le runner, sans ports publiés. Le résumé GitHub Actions affiche les résultats et la couverture cumulée. Les rapports et les diagnostics d’échec sont disponibles pendant sept jours dans **Artifacts**.

## Production

Le [guide de déploiement](deploy/README.md) couvre Caddy, les comptes PostgreSQL, les migrations, les sauvegardes et la restauration.
