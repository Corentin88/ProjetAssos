# ProjetAssos V1 — Clôture de l’audit de sécurité

Ce document complète [README.md](README.md). Il récapitule l’état des constats SEC-001 à SEC-014, les décisions validées, les tests réellement exécutés et ce qui reste à contrôler sur l’hébergement définitif. Il ne constitue ni une attestation de conformité RGPD ou CNIL ni une preuve de sécurité opérationnelle. Les contrôles ont porté sur le code et sur des environnements de recette isolés, pas sur la future production.

Le rapport d’audit d’origine n’est pas versionné. Les intitulés de SEC-002, SEC-005 et SEC-006 sont déduits des commits de correction et doivent être rapprochés de ce rapport.

## État des constats

Légende : **CV** corrigé et vérifié en recette · **CC** corrigé, à valider sur l’environnement cible · **AT** atténué, risque résiduel accepté · **DOC** documenté · **DEC** maintenu par décision fonctionnelle.

| Constat | État | Protection en place | Vérification |
|---|---|---|---|
| SEC-001 Poppler (conversion PDF) | CV + CC | Service `pdf-worker` distinct : sans réseau, système de fichiers en lecture seule, toutes capacités retirées, utilisateur 10001, 32 processus et 1,25 Gio au plus, `tmpfs` privé, socket Unix dédié, sans accès aux médias. Paquet Poppler corrigé. API en 503 si le worker est arrêté | Tests unitaires du protocole et du rendu, E2E PDF (8 tests) ; worker de développement : `healthy`, `poppler-utils`/`libpoppler134` 24.02.0-1ubuntu9.11, `network=none`, `readonly`, `cap_drop=ALL` |
| SEC-002 Version de Node.js | CC | Images `node:22.23.5` (développement et production) | Builds locaux OK ; reconstruire les images sur la cible |
| SEC-003 Comptes PostgreSQL | CV + CC | `postgres` (administration), `projetassos_migrator` (propriétaire, migrations), `projetassos_app` (DML seulement). Droits par défaut et [app-privileges.sql](../back/prisma/app-privileges.sql) rejoué après chaque migration | Recette PostgreSQL 18 : DDL, `TRUNCATE`, tables temporaires, création de rôle ou de base, `_prisma_migrations`, `pg_read_file` et `COPY … PROGRAM` refusés au compte applicatif ; toutes les suites E2E exécutées avec ce compte ; image `migrate` testée en lecture seule |
| SEC-004 Inscription | CV | Inscription immédiate, 201 et 409 conservés, quotas par IP (6/min) et global (16/5 s), IP lue seulement via le proxy de confiance | E2E PostgreSQL (201, 409 identiques, 429, reprise après expiration, `X-Forwarded-For` non fiable ignoré). Énumération : risque accepté |
| SEC-005 Quotas de récupération de mot de passe | CV | Limitation des demandes de réinitialisation et de premier mot de passe | E2E `password-reset-postgres` (2 tests) |
| SEC-006 Purge des IP des quotas en mémoire | CV | Fenêtres expirées purgées par minuterie, plafond d’adresses suivies | Tests unitaires `request-limit` |
| SEC-007 Mesure d’audience | DEC + DOC | Consentement explicite ; refus et retrait ; choix mémorisé 180 jours ; compteurs quotidiens sans IP ni identifiant ; 90 jours | Navigateur : aucun envoi avant choix ni après refus, envoi après accord, choix de 180 jours, effacement à la révocation ; base : colonnes `day`, `page`, `article_key`, `page_views`, `visits` uniquement |
| SEC-008 Services tiers | CV (YouTube) + DEC (OpenStreetMap) + DOC | Lecteur YouTube chargé seulement après clic, aperçu local ; tuiles OSM chargées automatiquement quand la carte est visible, référent réduit à l’origine ; avatars Google sans référent ; IGN appelé par le serveur | Navigateur (requêtes tierces interceptées et bloquées) : aucune requête YouTube avant clic, `youtube-nocookie.com` après ; 8 tuiles OSM sans clic, référent `origine/` ; aucun autre tiers ; aucun cookie renvoyé par le serveur de tuiles |
| SEC-009 Performances | AT | Instantané public mutualisé, cache de 5 s invalidé par toute écriture d’administration ; analyse GPX publique en cache (8 entrées), publication revérifiée à chaque requête | Tests unitaires (concurrence, expiration, invalidation pendant un calcul, échec) ; E2E sur 400 articles ; navigateur : 12 articles par page, page 2, recherche d’un article de la page 3 |
| SEC-010 Sessions et rôles | CV | Révocation dans la même transaction lors d’une promotion, d’une rétrogradation, d’une suspension ou d’une réactivation ; protection du dernier administrateur ; aucun rejeu automatique d’une écriture. Aucun MFA en V1 (décision) | E2E PostgreSQL (8 tests, connexions locales et Google simulées, opérations concurrentes) ; navigateur : session d’un membre révoquée après changement de rôle, redirection vers la connexion, un seul rafraîchissement |
| SEC-011 Restauration | CV + CC | [restore-neutralize.sql](restore-neutralize.sql) : sessions, jetons et liens révoqués, envois `PENDING` passés `UNCERTAIN` ; restauration en tant que migrateur ; contrôle de l’archive des médias | Recette : sauvegarde, restauration dans une base vide, droits rétablis, neutralisation complète ; contrôle d’archive avec lien symbolique et FIFO refusés sous Linux |
| SEC-012 Journal d’administration | AT | Suppression réservée aux administrateurs ; trace avec action, élément et date de l’entrée supprimée, sans recopier sa description | E2E : 403 pour un membre, 204, trace exacte, 404 au second essai ; navigateur : page du journal |
| SEC-013 Fichiers et liens symboliques | CV + CC | Ouverture `O_NOFOLLOW` et `O_NONBLOCK`, contrôle du type sur le descripteur ouvert (médias, PDF, GPX, avatars) ; démarrage refusé si un répertoire de stockage est un lien ; chemins validés par expression stricte | Conteneur Linux sans réseau : lien vers `/etc/passwd`, FIFO et répertoire refusés ; répertoire lié refusé au démarrage ; backend de développement redémarré avec le contrôle |
| SEC-014 Métadonnées GPX | DEC + AT | Fichiers intacts, un seul bouton, variante enrichie IGN servie quand elle existe ; avertissement dans l’éditeur avant publication | Tests unitaires de détection ; navigateur : avertissement, liste (horaires, auteur, logiciel, point d’intérêt, extensions) et mention des horaires masqués mais présents |

Aucun constat n’est bloquant pour la V1.

## Décisions fonctionnelles validées

- Inscription immédiate, réponses 201 et 409, risque d’énumération accepté.
- Aucun MFA en V1. Gestion des sessions inchangée.
- Mesure d’audience : consentement explicite, refus et retrait, choix de 180 jours, statistiques quotidiennes détaillées, agrégats conservés 90 jours, sans arrondi ni masquage des petits effectifs.
- Cartes OpenStreetMap chargées automatiquement lorsqu’elles deviennent visibles, sans clic préalable ni lien avec le consentement d’audience.
- GPX : fichiers jamais nettoyés automatiquement, avertissement dans l’éditeur, un seul bouton de téléchargement.
- Pas de refonte de l’administration.

## Données transmises à des tiers

| Service | Qui se connecte | Quand | Données transmises |
|---|---|---|---|
| YouTube (youtube-nocookie.com) | Navigateur | Après clic sur « Lire la vidéo » | IP, origine du site, identifiant de vidéo ; dépôt possible d’informations par Google après lecture |
| OpenStreetMap (tuiles) | Navigateur | Carte visible à l’écran | IP, origine du site (sans chemin), navigateur. La fondation OSM publie des statistiques agrégées et anonymisées de ses journaux de tuiles. Aucun cookie constaté |
| Avatars Google | Navigateur | Affichage de l’avatar d’un membre ayant choisi sa photo Google | IP, sans référent |
| Connexion Google | Navigateur puis serveur | À la demande de l’utilisateur | Identité et e-mail vérifié |
| IGN Géoplateforme | Serveur | Recherche d’adresse et enrichissement GPX en administration | Adresse saisie, coordonnées des points |
| Relais SMTP | Serveur | Invitations, liens de sécurité, réponses au contact | Destinataire et message |

Politique d’usage des tuiles OSM, vérifiée en recette : URL HTTPS, référent valide envoyé, attribution visible, pas de préchargement ni d’usage hors ligne. Point mineur : l’attribution affichée est « © OpenStreetMap », avec un lien vers la page de droits d’auteur, alors que la politique cite « © OpenStreetMap contributors ». À faire confirmer avant l’ouverture. Le service est fourni sans garantie de disponibilité et peut bloquer un usage jugé excessif : la carte affiche alors un message et les repères restent visibles.

## Risques résiduels acceptés

- **Énumération des comptes** par le 409 de l’inscription, limitée par les quotas.
- **Petits effectifs d’audience** : un compteur « 1 vue » ne désigne personne, mais un administrateur qui sait qui a reçu un lien peut faire un rapprochement. Les compteurs restent détaillés par décision.
- **GPX** : le fichier téléchargé par les membres peut contenir horaires, auteur, logiciel, points d’intérêt et données d’appareil, même si l’article les masque. La variante enrichie IGN ne garde que tracé, altitudes et horaires.
- **Journal** : un administrateur, ou une API compromise, peut supprimer des entrées ; chaque suppression laisse une trace.
- **Restauration** : les données effacées après la sauvegarde réapparaissent ; leur suppression doit être rejouée à partir d’un registre.
- **Volumétrie** : l’instantané public transporte le texte de tous les articles publiés (2,2 Mio non compressés pour 400 articles de recette). Les listes d’administration ne sont pas paginées.
- **Quotas** en mémoire : propres à une instance, remis à zéro au redémarrage.
- **Tiers** : disponibilité d’OpenStreetMap, de YouTube et de l’IGN non garantie.

## Tests exécutés (phase 2C)

- Tests unitaires backend : 61 réussis, 1 ignoré sous Windows (liens symboliques), vérifié séparément sous Linux.
- E2E backend, toutes exécutées avec le compte PostgreSQL restreint : 56 réussis sur 56, aucun ignoré (12 fichiers). Pour les deux tests de réponse au contact qui simulent une panne SQL, les triggers sont posés par une connexion de préparation distincte (`PROJETASSOS_R02_FIXTURE_DATABASE_URL`, compte propriétaire). Sans cette connexion, ils échouent avec un message de configuration explicite. Aucun trigger ne subsiste après exécution.
- TypeScript, builds NestJS et React, validation Prisma : OK. Lint : aucune erreur, 11 avertissements préexistants ou de même nature.
- Docker Compose développement et production valides. En production, seul Caddy publie des ports (80, 443 TCP/UDP) ; `back`, `migrate` et `pdf-worker` sont en lecture seule avec `no-new-privileges` ; `pdf-worker` est sans réseau. En développement, tous les ports sont liés à `127.0.0.1`.
- Recette navigateur réelle : Chrome headless sur une pile isolée (base de recette, compte restreint, données fictives, requêtes tierces bloquées). 35 contrôles sur 35.

Non couvert par la recette navigateur : lecture de PDF dans le navigateur, conversion PDF réelle de bout en bout, connexion Google réelle, envoi SMTP réel, affichage mobile. La liste de contrôle manuelle ci-dessous les couvre.

## Contrôles manuels avant l’ouverture

1. Ouvrir un article avec PDF intégré et un PDF en lien : lecture, téléchargement, aperçu des pages.
2. Arrêter `pdf-worker` : une nouvelle conversion répond 503 et les aperçus existants restent visibles. Le redémarrer.
3. Se connecter avec Google, puis promouvoir et rétrograder ce compte : reconnexion exigée à chaque fois.
4. Administrateur seul : se rétrograder doit être refusé ; avec deux administrateurs, se rétrograder renvoie vers la connexion.
5. Envoyer une réponse au contact avec le relais SMTP réel de recette.
6. Sur mobile : bouton « Lire la vidéo », carte, avertissement GPX dans l’éditeur.

## Contrôles requis sur l’hébergement Linux

- Générer quatre secrets indépendants, en mode `0600` ; vérifier que le contrôle des droits du README renvoie `f|f`.
- Reconstruire toutes les images. Vérifier la version de Poppler et l’état `healthy` du worker, puis réaliser une conversion bénigne.
- Vérifier que l’API démarre sur le volume média réel et qu’un lien symbolique placé dans un volume de test est refusé.
- Vérifier la chaîne de proxy et la limite par IP depuis deux clients, ainsi que les en-têtes de sécurité de Caddy.
- Faire une sauvegarde puis une restauration complète sur un hôte de récupération, avec la neutralisation, avant l’ouverture.
- Fixer la fréquence, la rétention, la copie chiffrée hors hôte et le responsable des sauvegardes ; tenir un registre des demandes d’effacement.
- Optionnel : exporter régulièrement le journal d’administration avec la sauvegarde hors hôte.

## Validations juridiques à obtenir par l’association

- Textes de la politique de confidentialité, des mentions légales et de l’information sur les services tiers.
- Base légale et durées : choix d’audience (180 jours), agrégats (90 jours), autres données.
- Inscription des traitements au registre (audience, comptes, contact, sauvegardes).
- L’exemption de consentement prévue par la CNIL pour certains outils d’audience n’est **pas** démontrée : le consentement reste requis.
- Formulation de l’attribution OpenStreetMap.

## Reporté à une version ultérieure

- Recherche et pagination côté serveur au-delà d’environ 1 000 articles ou 5 Mio d’instantané.
- Pagination des listes d’administration au-delà de quelques milliers d’éléments.
- Copie des avatars Google sur le serveur, pour supprimer toute connexion directe des visiteurs à Google.
- Copie indépendante ou scellement du journal d’administration.
- MFA administrateur, si l’association le souhaite.
