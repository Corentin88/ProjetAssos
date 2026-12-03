# ProjetAssos en production

La pile `projetassos-production` utilise des réseaux et des volumes distincts du développement. Caddy sert React et transmet `/api` à NestJS sur le même domaine. Seul Caddy publie des ports. PostgreSQL, NestJS et les médias restent sur les réseaux ou volumes Docker.

Caddy peut renvoyer le document HTML de la SPA avec un statut HTTP 200 quand React affiche une page 404 ou 409. En cas de conflit sur le callback Google, une navigation qui préfère le HTML reçoit une redirection HTTP 303 vers `/#/erreur/409`. Un client qui attend du JSON reçoit un statut HTTP 409. Les autres réponses API conservent leur statut HTTP.

## Préparer l’hôte

- Installer Docker Engine et le plugin Compose v2 sur un hôte Linux. Publier l’enregistrement DNS du domaine vers cet hôte. Ouvrir TCP 80 et 443, et UDP 443 pour HTTP/3. Caddy obtient et renouvelle automatiquement les certificats. Conserver ses volumes `/data` et `/config`.
- Créer `.env.production` à partir de [l’exemple](../.env.production.example). Restreindre ce fichier à `0600`. Choisir un domaine et un e-mail ACME valides. Générer quatre secrets indépendants avec `openssl rand -hex 32`. Renseigner SMTP et l’expéditeur avant l’invitation du premier administrateur. Configurer Google si utilisé.
- Si le réseau Docker `172.30.72.0/24` chevauche un réseau de l’hôte, modifier ensemble `EDGE_SUBNET`, `EDGE_IP_RANGE` et `EDGE_IP`. `EDGE_IP` doit rester dans le sous-réseau mais hors de `EDGE_IP_RANGE`, réservée aux adresses dynamiques. Caddy remplace l’en-tête d’IP transmis à l’API. NestJS fait confiance à la seule IP de Caddy configurée par Compose. Si un CDN ou un autre proxy précède Caddy, adapter la chaîne de confiance et vérifier la limite par IP depuis deux clients avant ouverture.
- Le réseau interne `database` reçoit un sous-réseau du pool par défaut de Docker. Sur un hôte qui compte déjà de nombreux réseaux, ce pool peut atteindre `172.30.0.0/16` et chevaucher `EDGE_SUBNET` : Compose refuse alors de créer `edge`. Choisir dans ce cas un `EDGE_SUBNET` libre (`docker network inspect` liste les sous-réseaux utilisés).
- `FRONT_ORIGIN` et `API_ORIGIN` ciblent le même domaine HTTPS. Les cookies gardent `HttpOnly`, `SameSite=Lax` et `Secure`. Si Google est activé, déclarer `https://<domaine>/api/v1/auth/google/callback` comme URI de redirection. Pour SMTP, utiliser TLS direct (`smtps://`) ou STARTTLS : en production, l’API exige STARTTLS sur une URL `smtp://` et refuse un relais en clair. L’invitation du premier administrateur échoue alors avec « Invitation impossible. Vérifier SMTP… ».

## Premier démarrage

Depuis le répertoire du projet, définir la commande dédiée à la production. Utiliser un fichier de variables distinct de celui du développement.

```sh
dc() { docker compose -p projetassos-production --env-file .env.production -f compose.production.yaml "$@"; }
dc --profile operations config --quiet
dc --profile operations build back front migrate pdf-worker document-worker
dc up -d --wait db
dc run --rm --no-deps migrate
dc up -d --wait pdf-worker document-worker back front
```

Le volume PostgreSQL 18 est monté sur `/var/lib/postgresql`. Son initialisation ([postgres-init.sh](postgres-init.sh)) sépare trois comptes :

| Compte | Usage | Droits |
|---|---|---|
| `postgres` | Administration, sauvegarde, restauration | Superutilisateur, jamais utilisé par l’API |
| `projetassos_migrator` | Service `migrate` uniquement | Propriétaire de la base et du schéma `public` ; ni création de rôle ni de base |
| `projetassos_app` | API NestJS | `SELECT`, `INSERT`, `UPDATE`, `DELETE` sur les tables, usage des séquences ; aucun DDL, ni `TRUNCATE`, ni table temporaire, ni accès à `_prisma_migrations` ; 40 connexions au plus |

Les droits par défaut du migrateur donnent automatiquement ces droits limités sur les tables créées par les migrations suivantes. Après chaque `prisma migrate deploy`, le service `migrate` rejoue aussi [app-privileges.sql](../back/prisma/app-privileges.sql), idempotent, qui couvre les tables restaurées. Modifier `.env.production` seul ne change pas les mots de passe d’un cluster déjà initialisé.

Le service ponctuel `migrate` exécute `prisma migrate deploy` avec la configuration et les fichiers du dépôt. Attendre son succès avant de démarrer l’API. Après le démarrage, vérifier `dc ps` et `curl -fsS https://<domaine>/api/v1/health`.

### Contrôler et renouveler les comptes PostgreSQL

Contrôle après le premier démarrage : le compte applicatif ne doit pas pouvoir modifier la structure.

```sh
dc exec -T db psql -XAt -U postgres -d projetassos -c \
  "SELECT has_schema_privilege('projetassos_app','public','CREATE'), has_table_privilege('projetassos_app','_prisma_migrations','SELECT')"
# Résultat attendu : f|f
```

Renouvellement d’un mot de passe (par exemple au départ d’une personne ayant eu accès au serveur) : générer une nouvelle valeur, la reporter dans `.env.production`, l’appliquer au cluster puis redémarrer le service concerné.

```sh
dc exec db psql -X -U postgres -d projetassos -c '\password projetassos_app'
dc up -d --wait back
```

Pour `projetassos_migrator`, seul le prochain lancement de `migrate` utilise la nouvelle valeur. Les mots de passe restent uniquement dans `.env.production` (mode `0600`) et dans le cluster, jamais dans le dépôt ni dans un ticket.

Une installation créée avant la séparation des comptes (ancien `projetassos_app` propriétaire) se convertit hors trafic : API arrêtée et sauvegarde vérifiée. En tant que `postgres`, créer `projetassos_migrator`, exécuter `REASSIGN OWNED BY projetassos_app TO projetassos_migrator`, rejouer [postgres-init.sh](postgres-init.sh) (idempotent) puis `dc run --rm --no-deps migrate`. Tester la conversion sur une copie restaurée avant de l’appliquer.

`pdf-worker` exécute Poppler dans un conteneur sans interface IP externe ni accès aux médias. Le volume `pdf_socket` contient le socket Unix dédié. L’API utilise ce volume en lecture seule avec le groupe numérique `10001`. Les fichiers temporaires restent dans le `tmpfs` privé du worker, et le volume du socket reste hors sauvegarde.

Vérifier l’état `healthy` du worker avec `dc ps pdf-worker`, puis les paquets avec `dc exec -T pdf-worker dpkg-query -W poppler-utils libpoppler134`. Si le worker est arrêté, les nouvelles conversions répondent 503. Le téléchargement, la consultation native autorisée et les aperçus déjà générés restent disponibles. `dc restart pdf-worker` relance le rendu sans redémarrer l’API. Après une mise à jour du paquet ou du protocole, reconstruire les deux services et vérifier une conversion bénigne avant l’ouverture au public.

Le convertisseur LibreOffice `document-worker`, défini dans [compose.documents.yaml](../compose.documents.yaml), est sans réseau et joignable par le socket Unix privé du volume `document_worker_socket`. Il ne monte ni le volume des médias ni les secrets de l’API et n’accède pas à PostgreSQL. Vérifier `dc ps document-worker` et ses journaux. Le volume du socket n’est pas inclus dans les sauvegardes.

Aucune analyse antivirus n’est effectuée sur les documents. Seuls les administrateurs importent des fichiers, et un document accepté a un format et une structure validés sans être garanti exempt de logiciel malveillant. Une installation qui exécutait les anciens services `document-clamav` et `document-signatures` les retire avec `dc up -d --remove-orphans`. Les volumes `projetassos-production_document_clamav_socket` et `projetassos-production_document_signatures` peuvent ensuite être supprimés par l’exploitant avec `docker volume rm`. Ils ne contiennent aucune donnée métier.

Si aucun administrateur n’existe, utiliser l’invitation existante.

```sh
export BOOTSTRAP_ADMIN_EMAIL=admin@example.org
export BOOTSTRAP_ADMIN_FIRST_NAME=Prenom
export BOOTSTRAP_ADMIN_LAST_NAME=Nom
dc run --rm --no-deps -e BOOTSTRAP_ADMIN_EMAIL -e BOOTSTRAP_ADMIN_FIRST_NAME -e BOOTSTRAP_ADMIN_LAST_NAME back node dist/src/bootstrap-admin.js
```

## Sauvegarder et mettre à jour

Préparer un répertoire privé `0700`, appartenant au compte d’exploitation, hors du dépôt et sur un stockage chiffré. Le script Linux exige Bash, Docker Compose, `flock`, GNU `tar`, `stat` et `mv` (coreutils) ainsi que `sha256sum`. Il vise le projet Compose `projetassos-production`. `PROD_COMPOSE_PROJECT` permet d’en désigner un autre, par exemple sur un hôte de récupération.

```sh
BACKUP_DIR=/srv/projetassos-backups bash deploy/backup.sh
```

Le script refuse un répertoire relatif, situé dans le dépôt ou qui n’est pas en `0700`. Il refuse aussi une seconde sauvegarde simultanée. Il suspend brièvement l’API si elle tourne. Il crée un dump PostgreSQL au format personnalisé et une archive de `/app/storage`. Il vérifie qu’ils sont lisibles, écrit leurs empreintes SHA-256 puis redémarre l’API si elle tournait. En cas d’échec (base indisponible, archive illisible), il supprime le dossier partiel, relance l’API et sort avec un code non nul. `PROD_ENV_FILE` permet d’utiliser un fichier de variables hors du dépôt. Éviter toute migration ou écriture manuelle pendant la sauvegarde. Conserver une copie chiffrée hors hôte et fixer la fréquence et la rétention avec le responsable des données.

Pour une mise à jour, exécuter dans cet ordre. Poursuivre seulement après le succès de chaque commande.

```sh
dc --profile operations build back front migrate pdf-worker document-worker
dc stop back
BACKUP_DIR=/srv/projetassos-backups bash deploy/backup.sh
dc run --rm --no-deps migrate
dc up -d --wait pdf-worker document-worker back front
```

Si une migration échoue, garder l’API arrêtée le temps du diagnostic. Préparer une restauration sur une destination vide en cas de retour arrière.

## Restaurer sur une destination dédiée

Utiliser un hôte de récupération ou une installation de production neuve, avec une base et un volume médias vides. Le même projet Compose sur le même hôte réutilise les volumes existants. Démarrer uniquement `db` et garder `back` et `front` arrêtés jusqu’aux contrôles. Utiliser une archive issue d’une source de confiance.

Une sauvegarde reflète l’état à sa date. La restaurer fait réapparaître ce qui a changé depuis : sessions révoquées, comptes et contenus supprimés, liens envoyés par e-mail, réponses au contact en cours d’envoi. La procédure ci-dessous neutralise ce qui donne un accès ou déclenche un envoi. Elle ne peut pas, à elle seule, effacer de nouveau les données supprimées après la sauvegarde.

```sh
set -e
backup=/srv/projetassos-backups/projetassos-HORODATAGE
(cd "$backup" && sha256sum -c SHA256SUMS)
dc up -d --wait db
test -z "$(dc ps --status running -q back front)"
test "$(dc exec -T db psql -XAt -U postgres -d projetassos -c "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")" = 0
dc run --rm --no-deps -T --entrypoint sh back -ceu 'test -z "$(ls -A /app/storage)"'
dc exec -T db pg_restore -U postgres -d projetassos --role=projetassos_migrator \
  --no-owner --no-privileges --single-transaction --exit-on-error < "$backup/db.dump"
# L'archive ne doit contenir que des fichiers et des répertoires ordinaires (ni lien, ni périphérique, ni FIFO).
test -z "$(tar -tvzf "$backup/media.tar.gz" | grep -v '^[-d]')"
dc run --rm --no-deps -T --entrypoint sh back -ceu \
  'test -z "$(ls -A /app/storage)"; umask 077; exec tar -xzf - --no-same-owner --no-same-permissions -C /app/storage' \
  < "$backup/media.tar.gz"
dc run --rm --no-deps -T --entrypoint sh back -ceu \
  'test -z "$(find /app/storage ! -type f ! -type d)"; test -z "$(find /app/storage ! -user node)"'
dc run --rm --no-deps migrate
dc exec -T db psql -X -U postgres -d projetassos < deploy/restore-neutralize.sql
dc up -d --wait pdf-worker document-worker back front
```

[restore-neutralize.sql](restore-neutralize.sql) s’exécute en une transaction, avant le démarrage de l’API :

- les sessions et jetons de rafraîchissement restaurés sont révoqués : chacun se reconnecte ;
- les liens d’invitation, de réinitialisation et de changement d’adresse antérieurs deviennent invalides : renvoyer depuis l’administration les invitations encore utiles ;
- une réponse au contact restée `PENDING` passe `UNCERTAIN` : vérifier la boîte d’envoi SMTP avant de la confirmer ou de la renvoyer ;
- le bilan affiché (comptes, administrateurs actifs, réponses à vérifier, dernière entrée du journal) est à conserver dans le registre de la restauration.

L’API refuse de démarrer si un répertoire de stockage restauré est un lien symbolique, et ouvre les médias sans suivre de lien symbolique final.

Réconciliation des suppressions. Avant de rouvrir le service, recenser les suppressions intervenues depuis la date de la sauvegarde : demandes d’effacement traitées (registre de l’association), entrées « Compte supprimé » et suppressions de contenus du journal d’administration si l’instance d’origine est encore lisible, demandes reçues par courriel. Rejouer chaque suppression depuis l’administration et la noter dans le registre. Sans ces sources, la restauration peut faire réapparaître des données personnelles effacées entre-temps : l’indiquer dans le registre et prévenir le responsable des données.

Contrôler la santé de l’API, un article avec image et un téléchargement GPX réservé à un compte actif avant de basculer le trafic. Si une étape échoue, garder la destination hors service jusqu’à la reprise complète.

L’archive du volume média contient `storage/documents` avec les originaux et aperçus validés. Restaurer l’archive et le dump PostgreSQL correspondants ensemble. Vérifier la concordance des médias et ouvrir un original et un aperçu depuis un article de recette avec un compte actif. Les profils et fichiers de conversion restent dans le `tmpfs` et sont recréés à chaque traitement.

## Mesure d’audience

Le suivi démarre après un accord explicite dans « Confidentialité et mesure d’audience ». Le choix est conservé 180 jours dans le navigateur et peut être retiré à tout moment. Faire valider les mentions et cette politique par l’association avant l’ouverture publique.

- Une page vue correspond à l’affichage visible de l’accueil, des actualités, d’un article publié, de l’association ou du contact. Une actualisation du navigateur peut compter une nouvelle vue, à la différence d’un changement de filtre, de pagination ou d’ancre sur la même page. Le compte, les pages légales, les erreurs et les aperçus d’administration restent en dehors du suivi.
- Une visite commence à la première page comptabilisée dans un onglet ou après 30 minutes sans nouvelle vue. Le navigateur conserve seulement l’heure de la dernière vue dans l’onglet. Les visites représentent des débuts de parcours mesurés auprès des personnes ayant accepté, avec les limites liées aux onglets distincts, aux requêtes perdues et aux robots non identifiés.
- PostgreSQL conserve les agrégats par jour civil de Paris, type de page et identifiant d’article publié. Une clé primaire composite permet l’incrément atomique et les lectures par date. Les compteurs sortent de la fenêtre affichable après 90 jours calendaires et une tâche horaire les purge. La migration démarre avec des compteurs vides.
- Le suivi ne transmet ni URL brute, ni recherche, ni cookie de connexion, ni identifiant de visiteur. L’API identifie les robots déclarés et limite la cadence par instance et par adresse réseau en mémoire. Une erreur de comptage laisse la navigation continuer.

## Sécurité et intégrité des données

Le bilan de sécurité conservé dans la documentation interne décrit l’état de l’audit, les risques résiduels, les contrôles sur l’hébergement définitif et les validations juridiques restantes.

Les bilans internes ACID et SOLID documentent les garanties transactionnelles, le protocole d’écriture des fichiers, les tests de concurrence, l’architecture, le glossaire de l’API et les règles de développement (verrous, stockage, types de blocs, commentaires). Après une restauration ou un incident de stockage, contrôler la concordance entre PostgreSQL et le volume des médias (lecture seule, aucun fichier supprimé) :

```sh
dc run --rm --no-deps back node dist/src/media-reconcile.js
```

## Références

- [HTTPS automatique de Caddy](https://caddyserver.com/docs/automatic-https)
- [Express derrière un proxy inverse](https://expressjs.com/en/guide/behind-proxies.html)
- [Image PostgreSQL officielle](https://github.com/docker-library/docs/blob/master/postgres/README.md)
- [Prisma Migrate en production](https://www.prisma.io/docs/orm/prisma-migrate/workflows/development-and-production)
