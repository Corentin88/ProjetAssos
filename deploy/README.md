# ProjetAssos en production

Ce guide s’adresse à la personne qui déploie et maintient ProjetAssos sur un serveur Linux. L’installation locale et le développement sont décrits dans le [README principal](../README.md).

## Sommaire

- [État du déploiement](#état-du-déploiement)
- [Architecture de production](#architecture-de-production)
- [Préparer l’hôte](#préparer-lhôte)
- [Configuration](#configuration)
- [Courriels et newsletter (Resend)](#courriels-et-newsletter-resend)
- [PostgreSQL et privilèges](#postgresql-et-privilèges)
- [Workers PDF et documents](#workers-pdf-et-documents)
- [Premier déploiement](#premier-déploiement)
- [Mettre à jour l’application](#mettre-à-jour-lapplication)
- [Supervision et maintenance](#supervision-et-maintenance)
- [Sauvegardes](#sauvegardes)
- [Restauration](#restauration)
- [Configuration future des sauvegardes](#configuration-future-des-sauvegardes)
- [Tâches restant à effectuer au déploiement](#tâches-restant-à-effectuer-au-déploiement)
- [Mesure d’audience](#mesure-daudience)
- [Références](#références)

## État du déploiement

Aucun hébergeur, serveur ni nom de domaine n’a encore été retenu. Ce guide décrit une installation sur un serveur Linux générique (VPS) avec Docker. Il ne suppose aucun panneau d’administration.

| Élément | État |
|---|---|
| Pile Compose de production (`compose.production.yaml`) | Implémentée, construite et testée en CI sur chaque PR |
| HTTPS automatique avec Caddy | Implémenté, à valider sur le domaine définitif |
| Comptes PostgreSQL séparés et service de migration | Implémentés et testés en CI |
| Workers PDF et documents isolés | Implémentés et testés en CI |
| Scripts `deploy/backup.sh` et `deploy/restore.sh` | Implémentés. Garde-fous testés en CI. Restauration complète validée sur un environnement fictif isolé avec les images actuelles |
| Serveur, DNS, pare-feu, SMTP de production | À choisir et configurer |
| Resend (SMTP et newsletter) | Implémenté et testé avec une API simulée ; à configurer au déploiement, voir [Courriels et newsletter](#courriels-et-newsletter-resend) |
| Planification des sauvegardes, copie externe, alertes, surveillance | À configurer, voir [Configuration future des sauvegardes](#configuration-future-des-sauvegardes) |

## Architecture de production

Le projet Compose `projetassos-production` utilise des réseaux et des volumes distincts du développement.

| Service | Image | Rôle | Exposition |
|---|---|---|---|
| `front` | Caddy 2.11.9 et build React | HTTPS, fichiers statiques, relais de `/api` | Seul service publié : TCP 80 et 443, UDP 443 |
| `back` | Node.js 22, image de production | API NestJS | Réseaux `edge` et `database` |
| `db` | `postgres:18.7-trixie` | Base de données | Réseau `database` interne |
| `pdf-worker` | Ubuntu 24.04, Poppler | Rendu des pages PDF | Aucun réseau, socket Unix |
| `document-worker` | Ubuntu 24.04, LibreOffice | Validation et aperçu des documents | Aucun réseau, socket Unix |
| `migrate` | Image de migration | `prisma migrate deploy` puis privilèges | Ponctuel, profil `operations` |

Volumes persistants :

| Volume | Contenu | Sauvegardé |
|---|---|---|
| `postgres_data` | Cluster PostgreSQL | Oui, par dump |
| `media_storage` | Médias, avatars, PDF, documents, GPX et déclinaisons WebP | Oui, sauf les déclinaisons `content-variants` |
| `caddy_data`, `caddy_config` | Certificats et état de Caddy | Non, recréés automatiquement |
| `pdf_socket`, `document_worker_socket` | Sockets des workers | Non |

Les conteneurs tournent en lecture seule, sans capacité Linux (sauf `NET_BIND_SERVICE` pour Caddy), avec `no-new-privileges`. Leurs journaux sont limités à trois fichiers de 10 Mio par service.

Le traitement de la newsletter (file PostgreSQL, récapitulatif hebdomadaire, synchronisation des contacts, Broadcasts) s’exécute dans `back` : aucun service ni tâche planifiée supplémentaire.

**Jamais sur le serveur de production** : Mailpit, les comptes et données de test, Playwright et le projet Compose `projetassos-e2e`. Ils servent uniquement au développement et à la recette locale ou en CI. Ne jamais lancer `npm run env:*` du dossier `e2e/`, ni `docker compose --profile mail`, sur le serveur, et ne jamais transmettre `NEWSLETTER_SIMULATION` ou `RESEND_API_URL` à la production : `compose.production.yaml` ne les transmet pas.

Caddy renvoie le document HTML de la SPA avec un statut HTTP 200, y compris lorsque React affiche une page 404 ou 409. En cas de conflit sur le callback Google, une navigation qui préfère le HTML reçoit une redirection HTTP 303 vers `/#/erreur/409`, et un client qui attend du JSON reçoit un statut 409. Les autres réponses de l’API conservent leur statut.

## Préparer l’hôte

- Serveur Linux 64 bits avec Docker Engine et le plugin Compose v2.
- Un compte d’exploitation non root, membre du groupe `docker`. Ce groupe donne des droits équivalents à root : le réserver aux exploitants.
- Outils utilisés par les scripts de `deploy/` : Bash, `flock` (util-linux), GNU `tar`, coreutils (`stat`, `mv`, `sha256sum`, `sync`), `find`, `sed`, `grep`, et Git pour inscrire le commit dans le manifeste des sauvegardes.
- Un nom de domaine dont l’enregistrement DNS pointe vers le serveur.
- Pare-feu : ouvrir TCP 80 et 443, et UDP 443 pour HTTP/3. Les autres services ne publient aucun port.
- Un stockage chiffré, hors du dépôt, pour les sauvegardes.
- Le dépôt cloné sur le serveur, sur la branche `main`.

## Configuration

### Fichier `.env.production`

Créer `.env.production` à la racine du dépôt à partir de [l’exemple versionné](../.env.production.example), puis restreindre ses droits :

```sh
cp .env.production.example .env.production
chmod 0600 .env.production
```

Ce fichier n’est jamais versionné. Les secrets ne doivent apparaître ni dans le dépôt, ni dans un ticket, ni dans les journaux.

| Variable | Obligatoire | Usage |
|---|---|---|
| `PUBLIC_DOMAIN` | Oui | Nom DNS seul, sans schéma ni chemin. Sert à Caddy et aux origines de l’API. |
| `ACME_EMAIL` | Oui | Adresse de contact pour les certificats Let’s Encrypt. |
| `POSTGRES_PASSWORD` | Oui | Compte d’administration `postgres`. |
| `MIGRATOR_DB_PASSWORD` | Oui | Compte de migration. Hexadécimal, 32 caractères au moins. |
| `APP_DB_PASSWORD` | Oui | Compte de l’API. Hexadécimal, 32 caractères au moins, différent du précédent. |
| `AUTH_JWT_SECRET` | Oui | Signature des jetons d’accès. |
| `SMTP_URL`, `MAIL_FROM` | Pour les courriels | Invitations, liens de sécurité, réponses au contact, confirmations d’abonnement. Requis pour inviter le premier administrateur. |
| `NEWSLETTER_ENABLED`, `RESEND_*`, `NEWSLETTER_*` | Non | Envoi des nouvelles publications, voir [Courriels et newsletter](#courriels-et-newsletter-resend). Sans elles, aucune inscription n’est proposée. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Non | Connexion Google. |
| `PDF_MAX_MIB` | Non | Taille maximale des PDF, de 1 à 50 Mio (20 par défaut). |
| `EDGE_SUBNET`, `EDGE_IP_RANGE`, `EDGE_IP` | Non | Réseau entre Caddy et l’API (défaut `172.30.72.0/24`). |

Générer les quatre secrets indépendamment avec `openssl rand -hex 32`. Modifier `.env.production` après le premier démarrage ne change pas les mots de passe d’un cluster PostgreSQL déjà initialisé (voir [renouvellement](#contrôler-et-renouveler-les-comptes)).

### HTTPS et Caddy

Caddy obtient et renouvelle automatiquement les certificats pour `PUBLIC_DOMAIN`, à condition que le DNS pointe vers le serveur et que les ports 80 et 443 soient joignables. Conserver les volumes `caddy_data` et `caddy_config`.

Caddy applique les en-têtes de sécurité (CSP, HSTS, `X-Frame-Options`…), compresse les réponses, limite la taille des envois (images 21 Mio, avatars 11 Mio, PDF et documents 51 Mio, autres requêtes 10 Mio) et remplace l’en-tête `X-Forwarded-For` transmis à l’API.

### Origines, cookies et services externes

- `FRONT_ORIGIN` et `API_ORIGIN` sont dérivées de `PUBLIC_DOMAIN` (`https://<domaine>`). Les cookies sont `HttpOnly`, `SameSite=Lax` et `Secure`.
- **Google** : déclarer `https://<domaine>/api/v1/auth/google/callback` comme URI de redirection.
- **SMTP** : utiliser TLS direct (`smtps://`) ou STARTTLS. En production, l’API exige STARTTLS sur une URL `smtp://` et refuse un relais en clair. Sinon l’invitation du premier administrateur échoue avec « Invitation impossible. Vérifier SMTP… ».

### Réseau `edge` et adresse de confiance

L’API ne fait confiance qu’à l’adresse de Caddy (`EDGE_IP`) pour déterminer l’IP cliente utilisée par les quotas. Si `172.30.72.0/24` chevauche un réseau de l’hôte, modifier ensemble `EDGE_SUBNET`, `EDGE_IP_RANGE` et `EDGE_IP`. `EDGE_IP` doit appartenir au sous-réseau mais rester hors de `EDGE_IP_RANGE`, réservée aux adresses dynamiques.

Le réseau interne `database` reçoit un sous-réseau du pool par défaut de Docker. Sur un hôte qui compte déjà de nombreux réseaux, ce pool peut chevaucher `EDGE_SUBNET` et Compose refuse alors de créer `edge`. Choisir dans ce cas un sous-réseau libre (`docker network inspect` liste les sous-réseaux utilisés).

Si un CDN ou un autre proxy précède Caddy, adapter la chaîne de confiance et vérifier la limitation par IP depuis deux clients avant l’ouverture.

## Courriels et newsletter (Resend)

Deux usages distincts, deux clés distinctes :

| Usage | Service | Clé Resend | Variables |
|---|---|---|---|
| Courriels transactionnels : invitations, mots de passe, changement d’adresse, réponses au contact, confirmation d’abonnement | Resend SMTP | « Sending access » **limitée au domaine du CAPSC** | `SMTP_URL=smtps://resend:<clé>@smtp.resend.com:465`, `MAIL_FROM` |
| Envoi des nouvelles publications (récapitulatif hebdomadaire ou annonce de chaque première publication) | Resend Broadcasts | « Full access » réservée à ProjetAssos | `NEWSLETTER_ENABLED=true`, `RESEND_API_KEY`, `RESEND_SEGMENT_ID`, `RESEND_TOPIC_ID`, `NEWSLETTER_FROM_EMAIL`, `NEWSLETTER_FROM_NAME`, `RESEND_WEBHOOK_SECRET` ; facultatives : `NEWSLETTER_CAMPAIGN_MAX_AGE_HOURS` (24 par défaut, 1 à 168), `RESEND_DEDICATED_ACCOUNT` (`true` seulement pour un compte réservé au CAPSC) |

Le compte Resend peut être partagé avec un autre projet (portfolio) :

- **Permissions** : la clé « Sending access » ne peut qu’envoyer, depuis le seul domaine choisi. Les API Contacts, Segments, Topics, Broadcasts et la consommation exigent « Full access » ; Resend ne permet pas de limiter cette clé à un domaine ni à un segment. Elle peut donc lire et modifier **tout le compte**, y compris le domaine, les contacts, les clés et les webhooks de l’autre projet. Ne jamais la réutiliser ailleurs, la conserver uniquement dans `.env.production`, la révoquer à tout doute.
- **Séparation fonctionnelle** : domaine d’envoi propre au CAPSC (sous-domaine conseillé, ex. `news.<domaine>`), segment réservé « CAPSC – newsletter », Topic CAPSC (abonnement par défaut `opt_out`, visibilité `private`) : la page de préférences permet de quitter la seule newsletter du CAPSC. L’application cible toujours le segment, ne supprime aucun contact, ne lève jamais un désabonnement global (sauf `RESEND_DEDICATED_ACCOUNT=true`) et ne touche ni aux domaines, ni aux clés, ni aux webhooks.
- **Limites d’un compte partagé** : un contact appartient à tout le compte ; un désabonnement global, d’un projet ou de l’autre, bloque toutes les diffusions (l’abonné apparaît « Synchronisation en échec »). Les quotas (contacts marketing, courriels transactionnels quotidiens et mensuels) sont communs.
- **Webhook obligatoire** : ProjetAssos exige `RESEND_WEBHOOK_SECRET` (`whsec_…`) ; sans lui, l’état reste « Configuration Resend incomplète » et les inscriptions restent fermées. C’est le webhook qui répercute dans l’administration un désabonnement fait chez Resend (lien du courriel, page de préférences) : sans lui, l’abonné resterait « actif » sur le site et serait réinscrit au segment à la prochaine synchronisation. L’offre gratuite n’a qu’**un** point de réception : s’il est déjà utilisé par l’autre projet, prévoir un compte Resend réservé au CAPSC ou une offre payante (5 points de réception en Pro). Ne jamais activer la newsletter sans webhook.
- **Contacts désinscrits** : retirés du segment et du Topic, jamais supprimés automatiquement. Nettoyage manuel dans le tableau de bord Resend, uniquement pour des contacts dont on est sûr qu’ils ne servent pas à l’autre projet.
- **Consommation** : Administration → Newsletter → Configuration → « Vérifier auprès de Resend » (lecture ponctuelle de `GET /usage`, compteurs du compte entier).
- **Offre gratuite** (resend.com/pricing et documentation, relevés le 19/12/2026, à revérifier à l’activation) : 100 courriels transactionnels par jour et 3 000 par mois, 1 000 contacts marketing, 3 segments, 3 domaines, 1 point de réception de webhooks, journaux conservés 30 jours. Les Broadcasts ne consomment pas le quota transactionnel. La documentation ne dit pas si ces limites s’appliquent par équipe : ne pas compter sur plusieurs équipes pour séparer les projets sans confirmation de Resend.
- **Données et contrat** : prestataire Plus Five Five, Inc. (Resend), San Francisco, États-Unis. L’accord de traitement (DPA) s’applique à tout compte ; la copie signée est dans Settings → Documents. Les transferts hors UE reposent sur les clauses contractuelles types de la Commission et sur la certification EU-U.S. Data Privacy Framework déclarée par Resend. La région d’envoi (ex. Irlande `eu-west-1`) ne choisit que le point d’expédition : contacts, journaux et métadonnées sont stockés aux États-Unis. Télécharger la copie signée du DPA et vérifier l’inscription sur dataprivacyframework.gov au moment de l’activation.

Paramètres d’envoi (Administration → Newsletter → Configuration → « Paramètres d’envoi », enregistrés en base, aucune variable d’environnement) :

- **Récapitulatif hebdomadaire** (par défaut, samedi 10 h 00, heure de Paris, changements d’heure gérés) : un seul Broadcast par échéance réunit les articles dont la première publication précède l’échéance (un article publié à l’instant exact de l’échéance part la semaine suivante). Aucun courriel sans nouvel article. Un article retiré ou supprimé avant l’envoi est écarté.
- **Un e-mail à chaque publication** : comportement de la V1.1 initiale.
- **Serveur arrêté à l’échéance** : au redémarrage, un seul récapitulatif est créé pour l’échéance la plus récente si elle date de moins de `NEWSLETTER_CAMPAIGN_MAX_AGE_HOURS` ; sinon l’échéance est sautée et ses articles, conservés, partent à l’échéance suivante. Jamais de série d’anciens récapitulatifs.
- **Changement de paramètres** : aucun envoi rétroactif ni doublon. Les articles en attente rejoignent le prochain récapitulatif ; au passage à l’envoi à chaque publication, ils partent aussitôt dans un récapitulatif unique. Une annonce déjà engagée chez Resend (Broadcast créé) termine son traitement.
- **Garanties** : verrou de ligne PostgreSQL sur les paramètres (un seul récapitulatif par échéance, même avec deux instances), réconciliation par le préfixe du nom du Broadcast (identifiant du récapitulatif) et relecture de son état avant tout envoi. Comme pour les annonces, un envoi « au plus une fois » n’est pas garanti par Resend : un résultat inconnu est marqué « À vérifier », jamais renvoyé à l’aveugle.

Checklist d’activation (domaine définitif disponible). Rien n’est configuré chez Resend tant que le domaine définitif n’est pas choisi ; les points marqués « réel » ne peuvent être validés qu’avec le service réel et restent des réserves jusque-là.

- [ ] Choisir le domaine définitif et faire pointer son DNS vers le serveur ; choisir le sous-domaine d’envoi.
- [ ] Ajouter le domaine d’envoi dans Resend, recopier chez OVH les enregistrements fournis (DKIM `resend._domainkey`, MX et TXT SPF `send`), ajouter `_dmarc`, puis vérifier le domaine dans Resend.
- [ ] Laisser désactivés le suivi des ouvertures et des clics.
- [ ] Créer la clé « Sending access » limitée au domaine CAPSC et la clé « Full access » `projetassos-newsletter` ; ne jamais réutiliser les clés de l’autre projet.
- [ ] Créer le segment « CAPSC – newsletter » et le Topic CAPSC (`opt_out`, `private`).
- [ ] Webhook (obligatoire, voir « Webhook obligatoire ») : `https://<domaine>/api/v1/newsletter/webhooks/resend`, événements `contact.updated`, `contact.deleted`, `contact.topics.updated` ; copier le secret de signature dans `RESEND_WEBHOOK_SECRET`.
- [ ] Renseigner `MAIL_FROM` et `NEWSLETTER_FROM_EMAIL` sur le domaine vérifié, `SMTP_URL`, les variables `RESEND_*`, puis `NEWSLETTER_ENABLED=true` (jamais `NEWSLETTER_SIMULATION` en production) et redémarrer l’API.
- [ ] **Archives** : avant d’activer la newsletter, vérifier qu’aucune campagne n’est en attente (`SELECT status, count(*) FROM newsletter_campaigns GROUP BY status;` ne doit renvoyer aucune ligne `PENDING`, `SENDING` ou `UNCERTAIN`). Les archives Overblog sont importées déjà publiées : seule une première publication dans l’application crée une campagne, et ni la migration newsletter ni l’opération de signature n’en créent.
- [ ] Administration → Newsletter → Configuration : état « Configuration Resend complète », vérification Resend réussie, quotas lus et suffisants pour le nombre d’abonnés (contacts marketing, envois quotidiens et mensuels du compte entier).
- [ ] Test réel de réinitialisation du mot de passe avec une adresse de recette autorisée.
- [ ] Test réel avec une adresse de recette : abonnement, confirmation, publication d’un article de test, réception (en envoi à chaque publication, puis d’un récapitulatif hebdomadaire réglé sur une échéance proche), désabonnement par le lien du courriel, mise à jour de l’administration par le webhook ; vérifier le champ `topic_id` du Broadcast dans Resend.
- [ ] Vérifier le rendu des courriels dans Gmail et Outlook (ordinateur et mobile), images bloquées comprises.
- [ ] Délivrabilité réelle : dans les en-têtes d’un courriel reçu, SPF, DKIM et DMARC à `pass` ; courriel hors du dossier indésirables chez Gmail et Outlook.
- [ ] Après la recette, désabonner et retirer du segment les adresses de recette.

### Restaurer sans renvoyer d’anciennes newsletters

`restore-neutralize.sql` ne traite pas les tables de la newsletter : les jetons de confirmation, l’état des abonnés et l’historique des campagnes reviennent tels qu’au moment de la sauvegarde. Procédure :

1. Mettre `NEWSLETTER_ENABLED=false` dans `.env.production` **avant** de restaurer. `restore.sh` le vérifie deux fois avant toute écriture (fichier et variable du shell, puis valeur réellement reçue par le conteneur `back`) et refuse la restauration (code 2) pour toute autre valeur qu’une valeur vide ou `false`. Il ne réactive jamais la newsletter.
2. Restaurer : l’API redémarre newsletter désactivée. Aucun appel à Resend : ni synchronisation des abonnés, ni création ou envoi de Broadcast. les campagnes sans Broadcast (annonces en attente du récapitulatif et récapitulatifs non engagés compris) passent « non envoyées » ; celles qui ont déjà un Broadcast sont seulement reportées. Aucun récapitulatif n’est créé tant que la newsletter est désactivée.
3. Comparer la liste des Broadcasts Resend à l’historique des campagnes de l’administration.
4. Comparer les contacts du segment « CAPSC – newsletter » aux abonnés actifs de la base, et désabonner depuis l’administration toute adresse désabonnée chez Resend depuis la sauvegarde (désabonnement global ou Topic). **Obligatoire avant l’étape 5** : à la réactivation, un abonné « actif » en attente de synchronisation est remis dans le segment et dans le Topic. Ne supprimer aucun contact ni aucun Broadcast chez Resend.
5. Contrôler l’onglet Campagnes : aucune campagne « En attente » ou « À vérifier » sans décision (une campagne « À vérifier » se tranche avec « Vérifier auprès de Resend »). Puis réactiver la newsletter (`NEWSLETTER_ENABLED=true`, redémarrage de l’API). À la reprise, l’état de chaque Broadcast existant est relu avant toute action : un Broadcast déjà envoyé est marqué « envoyé » sans nouvel envoi. Une annonce ou un récapitulatif de plus de 24 heures (`NEWSLETTER_CAMPAIGN_MAX_AGE_HOURS`) n’est jamais envoyé ; une échéance hebdomadaire plus ancienne que ce délai n’est jamais rattrapée. Les annonces rattachées à un récapitulatif (« regroupées ») ne sont jamais renvoyées isolément.

La comparaison des étapes 3 et 4 est manuelle : aucune commande de réconciliation n’est fournie.

### Signature des archives Overblog

L’opération [overblog-signature-association.sql](../back/prisma/operations/overblog-signature-association.sql) signe « CAPSC d’Arches » les articles importés depuis Overblog. Elle n’est jamais appliquée par `migrate`. À exécuter une seule fois, après l’import des archives et une sauvegarde manuelle, avec le compte propriétaire du schéma : d’abord en simulation, puis avec `-v expected=<N> -v apply=1`. Elle ne crée aucune campagne de newsletter. Ne pas la relancer sur une base où elle a déjà été appliquée ; l’annulation passe par le script `overblog-signature-association-annulation.sql` tant que la table `sauvegardes.signature_overblog` existe.

## PostgreSQL et privilèges

Le volume PostgreSQL 18 est monté sur `/var/lib/postgresql`. Au premier démarrage, [postgres-init.sh](postgres-init.sh) crée trois comptes :

| Compte | Usage | Droits |
|---|---|---|
| `postgres` | Administration, sauvegarde, restauration | Superutilisateur, jamais utilisé par l’API |
| `projetassos_migrator` | Service `migrate` uniquement | Propriétaire de la base et du schéma `public`, sans création de rôle ni de base |
| `projetassos_app` | API NestJS | `SELECT`, `INSERT`, `UPDATE`, `DELETE` sur les tables, usage des séquences. Aucun DDL, ni `TRUNCATE`, ni table temporaire, ni accès à `_prisma_migrations`. 40 connexions au plus |

Les droits par défaut du migrateur s’appliquent aux tables créées par les migrations suivantes. Après chaque `prisma migrate deploy`, le service `migrate` rejoue aussi [app-privileges.sql](../back/prisma/app-privileges.sql), idempotent, qui couvre les tables restaurées.

### Service de migration

Le service `migrate` (profil `operations`) exécute `prisma migrate deploy` avec les migrations embarquées dans son image, puis applique les privilèges. Il n’est jamais démarré avec la pile. Le lancer après la construction des images, sauvegarde faite et API arrêtée, puis attendre son succès avant de redémarrer l’API.

Les sauvegardes et restaurations prennent un verrou de maintenance commun, `/run/lock/projetassos-<projet>.lock`. Une migration manuelle doit prendre le même verrou, pour ne jamais s’exécuter pendant une sauvegarde. Les commandes de ce guide le font.

### Contrôler et renouveler les comptes

Après le premier démarrage, vérifier que le compte applicatif ne peut pas modifier la structure :

```sh
dc exec -T db psql -XAt -U postgres -d projetassos -c \
  "SELECT has_schema_privilege('projetassos_app','public','CREATE'), has_table_privilege('projetassos_app','_prisma_migrations','SELECT')"
# Résultat attendu : f|f
```

Pour renouveler un mot de passe, par exemple au départ d’une personne ayant eu accès au serveur : générer une nouvelle valeur, la reporter dans `.env.production`, l’appliquer au cluster puis redémarrer le service concerné.

```sh
dc exec db psql -X -U postgres -d projetassos -c '\password projetassos_app'
dc up -d --wait back
```

Pour `projetassos_migrator`, le prochain lancement de `migrate` utilise la nouvelle valeur.

## Workers PDF et documents

`pdf-worker` exécute Poppler. `document-worker`, défini dans [compose.documents.yaml](../compose.documents.yaml), exécute LibreOffice. Ils n’ont aucune interface réseau, ne montent ni les médias ni les secrets et n’accèdent pas à PostgreSQL. L’API leur transmet les fichiers par un socket Unix, dans un volume monté en lecture seule côté API avec le groupe `10001`. Les fichiers temporaires restent dans le `tmpfs` privé de chaque worker.

- Vérifier l’état `healthy` avec `dc ps pdf-worker document-worker`.
- Vérifier les paquets Poppler avec `dc exec -T pdf-worker dpkg-query -W poppler-utils libpoppler134`.
- Si un worker est arrêté, les nouvelles conversions répondent 503. Les téléchargements et les aperçus déjà générés restent disponibles.
- `dc restart pdf-worker` ou `dc restart document-worker` relance un worker sans redémarrer l’API.
- Après une mise à jour d’un paquet ou du protocole, reconstruire le worker et l’API, puis vérifier une conversion bénigne avant l’ouverture au public.

Aucune analyse antivirus n’est effectuée sur les documents. Seuls les administrateurs importent des fichiers. Un document accepté a un format et une structure validés, sans être garanti exempt de logiciel malveillant.

## Premier déploiement

Toutes les commandes s’exécutent depuis la racine du dépôt. Définir d’abord la commande Compose de production, utilisée dans la suite du guide :

```sh
dc() { docker compose -p projetassos-production --env-file .env.production -f compose.production.yaml "$@"; }
```

Puis :

```sh
dc --profile operations config --quiet
dc --profile operations build back front migrate pdf-worker document-worker
dc up -d --wait db
dc --profile operations run --rm --no-deps migrate
dc up -d --wait pdf-worker document-worker back front
```

Vérifier ensuite :

```sh
dc ps
curl -fsS https://<domaine>/api/v1/health
```

Contrôler les privilèges PostgreSQL ([voir ci-dessus](#contrôler-et-renouveler-les-comptes)).

### Créer le premier administrateur

SMTP doit être configuré. Sur une base sans administrateur :

```sh
export BOOTSTRAP_ADMIN_EMAIL=admin@example.org
export BOOTSTRAP_ADMIN_FIRST_NAME=Prenom
export BOOTSTRAP_ADMIN_LAST_NAME=Nom
dc run --rm --no-deps -e BOOTSTRAP_ADMIN_EMAIL -e BOOTSTRAP_ADMIN_FIRST_NAME -e BOOTSTRAP_ADMIN_LAST_NAME back node dist/src/bootstrap-admin.js
```

Le destinataire reçoit une invitation et définit son mot de passe via le lien.

## Mettre à jour l’application

Récupérer la version à déployer (`git pull --ff-only` sur `main`), puis exécuter dans cet ordre. Poursuivre seulement si chaque commande réussit.

```sh
dc --profile operations build back front migrate pdf-worker document-worker
dc stop back
BACKUP_DIR=/srv/projetassos-backups bash deploy/backup.sh --manual
flock -n /run/lock/projetassos-projetassos-production.lock \
  docker compose -p projetassos-production --env-file .env.production -f compose.production.yaml \
  --profile operations run --rm --no-deps migrate
dc up -d --wait pdf-worker document-worker back front
```

L’API est arrêtée avant la sauvegarde : le script la laisse arrêtée. `flock` lance la migration uniquement si aucune sauvegarde ou restauration n’est en cours.

Si une migration échoue, garder l’API arrêtée pendant le diagnostic. En cas de retour arrière, restaurer la sauvegarde manuelle sur une destination vide avec la version précédente du code.

## Supervision et maintenance

### Santé et journaux

| Contrôle | Commande |
|---|---|
| État et santé des services | `dc ps` |
| Santé de l’API depuis l’extérieur | `curl -fsS https://<domaine>/api/v1/health` |
| Journaux d’un service | `dc logs --tail 200 -f back` (ou `front`, `db`, `pdf-worker`, `document-worker`) |
| Journaux d’une migration | sortie de la commande `migrate` |
| Messages de contact échus mais conservés | avertissement « message(s) de contact échu(s) conservé(s) » dans les journaux de `back`, répété à chaque purge horaire : trancher la réponse incertaine dans Administration → Messages, le message est alors supprimé à la purge suivante |

Chaque service possède un contrôle de santé : requête sur `/api/v1/health` pour l’API, `/healthz` sur une adresse interne pour Caddy, requête SQL pour PostgreSQL et sonde dédiée pour chaque worker.

### Commandes de maintenance

| Besoin | Commande |
|---|---|
| Redémarrer un service | `dc restart <service>` |
| Arrêter la pile, volumes conservés | `dc stop` |
| Redémarrer la pile | `dc up -d --wait pdf-worker document-worker back front` |
| Concordance base et fichiers (lecture seule) | `dc run --rm --no-deps back node dist/src/media-reconcile.js` |
| Inventaire des déclinaisons WebP | `dc run --rm --no-deps back node dist/src/media-variants.js` |
| Générer des déclinaisons manquantes | `dc run --rm --no-deps back node dist/src/media-variants.js --generate --limit=500` |
| Retirer les déclinaisons orphelines | `dc run --rm --no-deps back node dist/src/media-variants.js --purge` |

`media-reconcile` sort avec le code 0 si tout concorde, 2 en présence de références sans fichier, de fichiers orphelins ou ignorés, et 1 en cas d’erreur. Il ne supprime rien. Ne lancer aucune de ces commandes pendant une sauvegarde : le script refuse de capturer les médias si un autre conteneur utilise leur volume.

## Sauvegardes

Le script [backup.sh](backup.sh) produit une sauvegarde vérifiée de la base et des fichiers. Les sauvegardes automatiques ne sont pas encore planifiées : voir [Configuration future des sauvegardes](#configuration-future-des-sauvegardes).

### Répertoire de sauvegarde

`BACKUP_DIR` doit être un chemin absolu vers un répertoire existant, hors du dépôt, qui n’est pas un lien symbolique, appartient au compte d’exploitation et a le mode `0700`. Le placer sur un stockage chiffré.

```sh
sudo install -d -m 0700 -o "$(id -un)" -g "$(id -gn)" /srv/projetassos-backups
```

Le répertoire de verrou `/run/lock` doit être accessible en écriture par le compte d’exploitation (c’est le cas par défaut sur Debian et Ubuntu). Sinon, définir `PROJETASSOS_LOCK_DIR`.

### Lancer une sauvegarde

```sh
BACKUP_DIR=/srv/projetassos-backups bash deploy/backup.sh --daily    # rotation quotidienne
BACKUP_DIR=/srv/projetassos-backups bash deploy/backup.sh --manual   # sauvegarde manuelle (par défaut)
```

- `--daily` est destiné au planificateur. Après publication de la nouvelle sauvegarde et retour de l’API à l’état sain, le script supprime les anciennes sauvegardes quotidiennes. Une seule sauvegarde quotidienne valide est ainsi conservée.
- `--manual` produit une sauvegarde qui n’est jamais supprimée par le script, par exemple avant une mise à jour. Les supprimer manuellement lorsqu’elles ne sont plus utiles.

La rotation ne supprime que les dossiers quotidiens au format actuel, plus anciens que la nouvelle sauvegarde, dont le manifeste indique `daily`. Les sauvegardes manuelles, les anciens formats et tout dossier inattendu sont conservés.

Variables facultatives : `PROD_ENV_FILE` (fichier de variables hors du dépôt), `PROD_COMPOSE_PROJECT` (autre projet Compose, par exemple sur un hôte de récupération), `PROJETASSOS_LOCK_DIR`, `BACKUP_API_HEALTH_TIMEOUT` (délai de retour à l’état sain, 180 secondes par défaut).

### Déroulement

1. Contrôle du répertoire, puis prise du verrou de maintenance commun et du verrou propre au répertoire.
2. Suppression des dossiers provisoires laissés par une exécution interrompue (coupure, arrêt forcé).
3. **Interruption de l’API** si elle tourne (arrêt avec un délai de 30 secondes). L’API est l’unique écrivain de la base et des fichiers.
4. Refus si un autre conteneur utilise le volume des médias, si une migration est en cours ou si d’autres clients restent connectés à la base.
5. Dump PostgreSQL au format personnalisé et archive de `/app/storage`, sans les déclinaisons WebP.
6. **Redémarrage de l’API**, puis vérifications sur les seuls fichiers produits : lecture intégrale du dump et de l’archive, qui ne doit contenir que des fichiers et des répertoires ordinaires.
7. Écriture du manifeste et des empreintes SHA-256, puis publication atomique du dossier et mise à jour du pointeur.
8. Attente du retour de l’API à l’état sain, puis rotation pour une sauvegarde `--daily`.

L’interruption de l’API dure le temps du dump et de l’archive. Le script journalise sa durée.

### Contenu d’une sauvegarde

```text
/srv/projetassos-backups/
├── latest-daily                                   nom du dernier dossier quotidien valide
├── latest-manual                                  nom du dernier dossier manuel valide
├── projetassos-daily-20270101T020000Z-AbCd1234/
│   ├── db.dump          dump PostgreSQL (format personnalisé)
│   ├── media.tar.gz     archive des fichiers, sans content-variants
│   ├── manifest.json    métadonnées
│   └── SHA256SUMS       empreintes de db.dump, media.tar.gz et manifest.json
└── projetassos-manual-…/
```

L’horodatage est en UTC. `manifest.json` ne contient ni donnée personnelle ni secret : type de sauvegarde, date, version et commit de l’application, indication d’un dépôt modifié, version de PostgreSQL, dernière migration appliquée et nombre de migrations, tailles des fichiers et nombre d’entrées de l’archive.

Les pointeurs `latest-daily` et `latest-manual` sont remplacés de façon atomique, uniquement après la publication d’une sauvegarde vérifiée. Ils servent notamment à la copie externe.

Pour vérifier une sauvegarde à la main :

```sh
(cd /srv/projetassos-backups/projetassos-daily-… && sha256sum -c SHA256SUMS)
```

### Codes de sortie

| Code | Signification |
|---|---|
| 0 | Sauvegarde publiée, API saine, rotation effectuée si `--daily` |
| 1 | Échec : aucune nouvelle sauvegarde publiée, aucune sauvegarde existante supprimée. L’API est relancée si elle tournait |
| 2 | Usage ou configuration refusés, aucune action effectuée |
| 3 | Autre opération de maintenance en cours (sauvegarde, restauration ou migration) |
| 4 | Sauvegarde publiée, mais API non revenue à l’état sain. Rotation non effectuée, ancienne sauvegarde conservée |

Tout code différent de 0 doit déclencher une alerte et une intervention.

## Restauration

Le script [restore.sh](restore.sh) restaure une sauvegarde vers une destination Compose **vide** : hôte neuf, installation de production neuve ou projet de récupération dédié. Aucune option ne permet d’écraser une base ou un stockage non vides. Une restauration complète a été validée sur un environnement fictif isolé avec les images actuelles. Elle reste à rejouer sur le futur serveur.

### Précautions

- Utiliser une sauvegarde issue d’une source de confiance, et de préférence la plus récente vérifiée.
- Utiliser une version du code égale ou plus récente que celle de la sauvegarde. Le script refuse une sauvegarde contenant une migration inconnue du dépôt.
- Préparer `.env.production` sur la destination. Le cluster est initialisé avec les mots de passe de la destination.
- Construire les images au préalable : `dc --profile operations build back front migrate pdf-worker document-worker`.
- Garder la destination hors trafic : le script démarre Caddy à la fin. Basculer le DNS ou ouvrir le pare-feu seulement après les contrôles finaux.
- Ouvrir un registre de restauration : sauvegarde utilisée, date, bilan affiché, suppressions rejouées.
- Ne jamais lancer une restauration sur le projet qui héberge les seules données en service.

### Lancer la restauration

Le projet Compose est obligatoire et n’a pas de valeur par défaut. Le chemin de la sauvegarde est absolu.

```sh
bash deploy/restore.sh --project projetassos-production /srv/projetassos-backups/projetassos-daily-20270101T020000Z-AbCd1234
```

Le script :

1. vérifie la sauvegarde sans rien écrire : nom du dossier, fichiers attendus, empreintes SHA-256, manifeste, chemins et types d’entrées de l’archive ;
2. prend le verrou de maintenance, vérifie l’appartenance des volumes, l’arrêt de `back`, `front` et `migrate`, et la présence des images ;
3. démarre PostgreSQL et contrôle que la base et le stockage sont vides et que les comptes de `postgres-init.sh` existent ;
4. contrôle le dump, sa version de PostgreSQL et la compatibilité de ses migrations avec le dépôt ;
5. dépose un marqueur de restauration en cours, restaure la base en une transaction, puis extrait les fichiers ;
6. lance `migrate`, qui applique les migrations manquantes et les privilèges ;
7. exécute [restore-neutralize.sql](restore-neutralize.sql) ;
8. contrôle automatiquement la concordance des médias : une référence sans fichier fait échouer la restauration, des fichiers orphelins produisent un avertissement ;
9. retire le marqueur, démarre les services et contrôle la santé de l’API.

Les anciennes sauvegardes sans manifeste (`projetassos-<horodatage>-<suffixe>`) restent acceptées. Leur compatibilité est alors contrôlée à partir du dump.

### Neutralisation des sessions et des liens

Une sauvegarde reflète l’état à sa date. La restaurer fait réapparaître ce qui a changé depuis : sessions révoquées, liens envoyés par courriel, comptes et contenus supprimés. `restore-neutralize.sql` s’exécute en une transaction, avant le démarrage de l’API :

- les sessions et jetons de renouvellement restaurés sont révoqués : chacun se reconnecte ;
- les liens d’invitation, de réinitialisation et de changement d’adresse deviennent invalides : renvoyer depuis l’administration les invitations encore utiles ;
- une réponse au contact restée `PENDING` passe `UNCERTAIN` : vérifier la boîte d’envoi SMTP avant de la confirmer ou de la renvoyer ;
- le bilan affiché (comptes, administrateurs actifs, réponses à vérifier, dernière entrée du journal) est à conserver dans le registre.

### Déclinaisons WebP

Les déclinaisons d’images ne sont pas sauvegardées. Après une restauration, elles sont régénérées à la première consultation de chaque image. Pour les préparer à l’avance, lancer plusieurs fois `dc run --rm --no-deps back node dist/src/media-variants.js --generate --limit=500` jusqu’à ce que l’inventaire n’indique plus de déclinaison manquante.

### Avant de rouvrir le service

1. **Réconcilier les suppressions** intervenues depuis la date de la sauvegarde : demandes d’effacement traitées (registre de l’association), entrées « Compte supprimé » et suppressions de contenus du journal d’administration si l’instance d’origine est encore lisible, demandes reçues par courriel. Rejouer chaque suppression depuis l’administration et la noter dans le registre. Sans ces sources, des données personnelles effacées peuvent réapparaître : l’indiquer dans le registre et prévenir le responsable des données.
2. Laisser la newsletter désactivée jusqu’à la réconciliation avec Resend ([Restaurer sans renvoyer d’anciennes newsletters](#restaurer-sans-renvoyer-danciennes-newsletters)).
3. Contrôler la santé de l’API, un article avec image, un original et un aperçu de document, et un téléchargement GPX avec un compte actif.
4. Basculer ensuite le trafic.

L’API refuse de démarrer si un répertoire de stockage restauré est un lien symbolique, et ouvre les médias sans suivre de lien symbolique final.

### Codes de sortie et restauration interrompue

| Code | Signification |
|---|---|
| 0 | Restauration terminée, services démarrés et sains |
| 1 | Échec avant toute écriture, destination intacte |
| 2 | Refus : usage, sauvegarde invalide ou incompatible, destination non vide |
| 3 | Autre opération de maintenance en cours |
| 4 | Échec après le début de l’écriture : destination partiellement restaurée, `back` et `front` laissés arrêtés |

Après un code 4, ou si le script signale une restauration précédente interrompue (marqueur `.restauration-incomplete` dans le stockage), la destination est inutilisable. Après avoir vérifié qu’il s’agit bien de la destination de récupération, supprimer ses conteneurs et ses volumes, puis relancer la restauration :

```sh
docker compose -p <projet-de-recuperation> --env-file .env.production -f compose.production.yaml \
  --profile operations down --volumes
```

Cette commande efface définitivement la base et les fichiers du projet indiqué. Ne jamais l’exécuter sur un projet qui contient des données en service.

## Configuration future des sauvegardes

Décisions validées pour le déploiement. Aucun de ces éléments n’est encore configuré.

### Planification et rétention

- Une sauvegarde quotidienne à **03 h 00, fuseau Europe/Paris**, avec `deploy/backup.sh --daily`.
- **Une seule sauvegarde quotidienne valide** conservée localement, sans rétention hebdomadaire ni mensuelle.
- L’ancienne sauvegarde n’est remplacée qu’après validation de la nouvelle. C’est le comportement actuel du script.
- Sauvegardes manuelles possibles à tout moment avec `--manual`, conservées indépendamment de la rotation.
- Planificateur : timer systemd ou Cron, à choisir selon le serveur. Le planificateur doit appliquer le fuseau Europe/Paris, y compris aux changements d’heure.
- Pas de n8n ni de nouveau microservice : un timer ou une tâche Cron qui enchaîne les scripts suffit.

### Copie externe chiffrée

- Une copie externe chiffrée de la dernière sauvegarde valide.
- Google Drive (offre gratuite) et Rclone sont envisagés, sans choix définitif.
- Les secrets d’accès au stockage externe et la clé de chiffrement sont conservés séparément du serveur, de façon sécurisée. Sans eux, la copie externe est inutilisable.

### Coordination entre la copie externe et la rotation locale

La rotation d’une sauvegarde `--daily` supprime le dossier quotidien précédent. Pour qu’une copie ne lise jamais un dossier en cours de suppression :

1. Enchaîner la sauvegarde et la copie dans la même tâche planifiée, la copie ne démarrant qu’après un code 0 ou 4.
2. Lire une seule fois le pointeur `latest-daily` pour déterminer le dossier à transférer.
3. Pendant le transfert, détenir le verrou du répertoire de sauvegarde (`flock` sur `BACKUP_DIR/.backup.lock`). Une sauvegarde lancée entre-temps sort alors avec le code 3, sans rotation.
4. Vérifier la copie distante (empreintes SHA-256) avant de considérer le transfert réussi.
5. Ne supprimer une copie distante qu’après la vérification de la suivante.

### Alertes et surveillance

- Alerte par courriel vers le développeur uniquement en cas d’échec : code de sortie différent de 0 de la sauvegarde, ou échec du transfert externe.
- Surveillance externe de l’absence de sauvegarde récente, par une solution gratuite à déterminer (par exemple un signal envoyé après chaque succès).
- Tester la réception de chaque alerte lors de la mise en place.
- Tester une restauration complète sur le futur serveur.

## Tâches restant à effectuer au déploiement

- [ ] Choisir l’hébergeur et le serveur, installer Docker et les outils listés.
- [ ] Choisir le nom de domaine, configurer le DNS et le pare-feu.
- [ ] Créer `.env.production` (mode `0600`) et générer les secrets.
- [ ] Configurer Resend (SMTP et newsletter) selon la [checklist dédiée](#courriels-et-newsletter-resend), et Google si utilisé ; laisser la newsletter désactivée jusqu’à la recette réelle.
- [ ] Effectuer le premier déploiement, contrôler les privilèges PostgreSQL et inviter le premier administrateur.
- [ ] Vérifier HTTPS, les en-têtes de sécurité et la limitation par IP derrière l’infrastructure réelle.
- [ ] Préparer le répertoire de sauvegarde chiffré et lancer une première sauvegarde manuelle.
- [ ] Planifier la sauvegarde quotidienne de 03 h 00 (Europe/Paris).
- [ ] Mettre en place la copie externe chiffrée et la conservation séparée des secrets.
- [ ] Configurer les alertes par courriel et la surveillance externe, puis tester leur réception.
- [ ] Réaliser une restauration complète de test sur le serveur, newsletter désactivée, en suivant la procédure [sans renvoi d’anciennes newsletters](#restaurer-sans-renvoyer-danciennes-newsletters).
- [ ] Importer les archives Overblog, puis appliquer une seule fois l’opération de [signature des archives](#signature-des-archives-overblog).
- [ ] Faire valider les mentions légales et la politique de confidentialité par l’association ; y ajouter la newsletter (données, consentement, conservation, désabonnement, Resend comme prestataire).

## Mesure d’audience

Le suivi démarre après un accord explicite dans « Confidentialité et mesure d’audience ». Le choix est conservé 180 jours dans le navigateur et peut être retiré à tout moment. Faire valider les mentions et cette politique par l’association avant l’ouverture publique.

- Une page vue correspond à l’affichage visible de l’accueil, des actualités, d’un article publié, de l’association ou du contact. Une actualisation du navigateur peut compter une nouvelle vue, à la différence d’un changement de filtre, de pagination ou d’ancre sur la même page. Le compte, les pages légales, les erreurs et les aperçus d’administration restent en dehors du suivi.
- Une visite commence à la première page comptabilisée dans un onglet ou après 30 minutes sans nouvelle vue. Le navigateur conserve seulement l’heure de la dernière vue dans l’onglet. Les visites représentent des débuts de parcours mesurés auprès des personnes ayant accepté, avec les limites liées aux onglets distincts, aux requêtes perdues et aux robots non identifiés.
- PostgreSQL conserve des agrégats par jour civil de Paris, type de page et identifiant d’article publié. Les compteurs sortent de la fenêtre affichable après 90 jours calendaires et une tâche horaire les purge.
- Le suivi ne transmet ni URL brute, ni recherche, ni cookie de connexion, ni identifiant de visiteur. L’API identifie les robots déclarés et limite la cadence par instance et par adresse réseau. Une erreur de comptage laisse la navigation continuer.

## Références

- [HTTPS automatique de Caddy](https://caddyserver.com/docs/automatic-https)
- [Express derrière un proxy inverse](https://expressjs.com/en/guide/behind-proxies.html)
- [Image PostgreSQL officielle](https://github.com/docker-library/docs/blob/master/postgres/README.md)
- [Prisma Migrate en production](https://www.prisma.io/docs/orm/prisma-migrate/workflows/development-and-production)
