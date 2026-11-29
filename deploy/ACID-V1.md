# ProjetAssos V1 — Clôture de l’audit ACID et de l’intégrité des données

Ce document complète [README.md](README.md) et [SECURITE-V1.md](SECURITE-V1.md). Il décrit les garanties transactionnelles réellement en place, les corrections de la phase 3, les tests qui les démontrent et les limites connues. Les tests ont été exécutés sur des bases PostgreSQL 18 de recette isolées, avec le compte applicatif restreint, et non sur la future production.

## Transactions critiques et verrouillage

Toutes les transactions utilisent le niveau READ COMMITTED de PostgreSQL. Seuls l’instantané public et le rapport de fréquentation sont lus en `REPEATABLE READ`. La cohérence repose sur un principe constant : **verrouiller la ligne, puis relire l’état avant d’écrire**.

| Opération | Mécanisme |
|---|---|
| Inscription, connexion, rafraîchissement | Une transaction ; verrou `FOR UPDATE` du compte ; un jeton de rafraîchissement réutilisé révoque toute la session |
| Rôle, statut, suppression de compte | Verrou consultatif `8476102`, puis verrous des comptes dans un ordre fixe ; révocation des sessions dans la même transaction ; dernier administrateur protégé par le code et par un trigger PostgreSQL |
| Jetons (invitation, réinitialisation, e-mail) | Contrôle préalable sans verrou, puis consommation unique sous verrou du compte ; argon2 calculé **hors** transaction |
| Articles (publication, programmation, corbeille, suppression) | `FOR UPDATE` sur l’article ; contrainte différée « version publique obligatoire » vérifiée au commit |
| Publication programmée | `FOR UPDATE SKIP LOCKED` et nouveau contrôle du statut et de l’échéance |
| Carrousel | Verrous consultatifs, `FOR UPDATE` trié, index unique et contrainte sur le statut publié |
| Médias et dossiers | `FOR UPDATE` sur le média supprimé ou remplacé ; `FOR KEY SHARE` sur le dossier ou le GPX utilisé ; clés étrangères en `RESTRICT` |
| Commentaires et modération | Auteur en `FOR NO KEY UPDATE`, article en `FOR SHARE`, commentaire en `FOR UPDATE` ; un seul dossier de modération par commentaire (unicité) |
| Réponse à un message de contact | Intention `PENDING` enregistrée avant SMTP ; une seule réponse non résolue par message (index unique partiel) ; état `UNCERTAIN` si l’issue est inconnue |
| Fréquentation | Une seule instruction `INSERT … ON CONFLICT DO UPDATE` par vue |

Un conflit d’écriture ou un interblocage (Prisma P2034) répond `409`, sans relance automatique (décision ACID-008).

## Protections assurées par PostgreSQL

- Clés étrangères : médias en `RESTRICT` ; compte supprimé en `SET NULL` pour les articles, commentaires et journal, en `CASCADE` pour les sessions, jetons, profil et notifications ; commentaires supprimés avec l’article.
- Contraintes CHECK : e-mail normalisé, identifiant ou invitation, cohérence de l’avatar, dates des sessions, jetons et articles, carrousel, types et formats de médias, aperçu PDF, agrégats de fréquentation.
- Triggers : profil obligatoire, version publique obligatoire, dernier administrateur, type de média imposé selon l’usage, réponses limitées à un niveau.
- Index uniques, dont l’index partiel `contact_replies_one_unresolved_idx`.

Exception : la référence d’un **GPX dans un bloc randonnée** est stockée en JSON, sans clé étrangère. Elle est protégée par le verrou `FOR KEY SHARE` posé à l’enregistrement de l’article, face au `FOR UPDATE` de la suppression (test de concurrence ci-dessous).

## Limites entre PostgreSQL et le système de fichiers

Un fichier et sa ligne SQL ne peuvent pas être validés dans une même transaction. Ordre retenu :

1. Écriture durable du nouveau fichier : création exclusive (`wx`, mode `0600`, aucun lien suivi), écriture complète, `fsync` du fichier, fermeture, `fsync` du répertoire. En cas d’échec, le fichier partiel est supprimé : aucune ligne ne peut encore le désigner.
2. Transaction SQL qui crée la référence.
3. Après un échec SQL, le fichier est supprimé seulement si aucune ligne ne le référence. Si l’issue du commit est incertaine, il est conservé.
4. Suppression ou remplacement : la ligne change d’abord, l’ancien fichier est supprimé après le commit.

Conséquence : une panne peut laisser un **fichier orphelin**, jamais une référence vers un fichier partiel issu de ce protocole. Le protocole est vérifié par les tests. La durabilité matérielle dépend du disque, du système de fichiers et de leurs caches ; elle ne se démontre pas par un test logiciel.

## Constats ACID

| Constat | Statut | Mesure |
|---|---|---|
| ACID-001 Historique d’un commentaire supprimé par son auteur | **Corrigé** | Les versions antérieures (`comment_edits`) sont supprimées dans la même transaction que le commentaire |
| ACID-002 Fichiers non synchronisés avant le commit | **Corrigé** | Écriture durable commune (`writeStoredFileDurably`) pour les images, PDF, aperçus PDF, GPX et avatars |
| ACID-003 Commentaires d’un compte supprimé | **Documenté, décision** | Texte conservé ; attribution « Utilisateur supprimé » ; lien vers le compte supprimé (`SET NULL`). Cette règle anonymise l’attribution, **pas** le contenu libre : une donnée personnelle écrite dans le texte reste présente |
| ACID-004 Fichiers orphelins | **Corrigé (outil)** | Commande de concordance en lecture seule ; aucun nettoyage automatique |
| ACID-005 Index partiel absent du schéma Prisma | **Corrigé** | Index déclaré (fonctionnalité `partialIndexes`) avec le prédicat normalisé par PostgreSQL ; contrôle de dérive `npm run prisma:drift` |
| ACID-006 Migrations sans transaction explicite | **Documenté** | Migrations appliquées inchangées ; règle ci-dessous pour les suivantes |
| ACID-007 Échecs silencieux de publication programmée | **Corrigé** | Journal technique : identifiant, date prévue, moment de l’échec, type d’erreur, tentatives 1, 2, 4, 8…, puis reprise |
| ACID-008 Pas de relance après conflit | **Accepté** | Réponse `409` conservée |
| ACID-009 Déconnexion possible au rafraîchissement | **Accepté** | Détection stricte de réutilisation conservée |
| ACID-010 Argon2 dans une transaction verrouillée | **Corrigé** | Contrôle préalable du jeton, hachage, puis consommation atomique sous verrou |

### Règle pour les futures migrations (ACID-006)

Les migrations `20261128000100` à `20261129000200` ne contiennent ni `BEGIN` ni `COMMIT`. Elles sont déjà appliquées et ne doivent pas être modifiées (sommes de contrôle Prisma). Pour chaque nouvelle migration PostgreSQL :

- encadrer par `BEGIN; … COMMIT;` lorsque toutes les instructions le permettent ;
- isoler dans une migration distincte les instructions incompatibles avec une transaction ou avec un usage dans la même transaction, par exemple `CREATE INDEX CONCURRENTLY` ou l’utilisation d’une valeur ajoutée par `ALTER TYPE … ADD VALUE` ;
- ne pas supposer que Prisma encapsule automatiquement la migration : ce comportement n’a pas été vérifié ;
- exécuter `npm run prisma:drift` sur une base de recette migrée avant de valider.

## Outils d’exploitation

### Concordance base / médias (lecture seule)

```sh
dc run --rm --no-deps back node dist/src/media-reconcile.js          # rapport lisible
dc run --rm --no-deps back node dist/src/media-reconcile.js --json   # rapport JSON
```

La commande n’instancie pas l’application : ni l’ordonnanceur ni les purges ne démarrent. Elle lit `media.path` et les trois répertoires connus (`content-images`, `trails`, `avatars`), sans suivre de lien symbolique. Elle signale :

- les références sans fichier ;
- les fichiers orphelins de plus d’une heure ;
- les fichiers récents non référencés (import peut-être en cours), qui ne sont jamais classés orphelins ;
- les entrées ignorées : liens, répertoires, fichiers spéciaux, noms inattendus.

Les anomalies sont revérifiées en fin d’analyse. Code de sortie : `0` cohérent, `2` anomalies à examiner, `1` erreur.

Aucune suppression n’est implémentée. Une suppression manuelle future devra :

1. arrêter l’API ou attendre plus d’une heure après le dernier import ;
2. relancer la commande ;
3. supprimer uniquement les chemins listés comme orphelins ;
4. conserver une sauvegarde vérifiée.

### Contrôle de dérive Prisma

```sh
DATABASE_URL=<base de recette migrée> npm run prisma:drift
```

Lecture seule (`prisma migrate diff --exit-code`) : `0` sans différence, `2` si le schéma diverge de la base, par exemple si une migration tentait de supprimer `contact_replies_one_unresolved_idx`.

## Tests

Suite dédiée `test/acid-postgres.e2e-spec.ts`. Elle exige `PROJETASSOS_ACID_TEST_DATABASE_URL` (compte applicatif) et `PROJETASSOS_ACID_FIXTURE_DATABASE_URL` (propriétaire, pour les barrières de verrou et les pannes simulées), toutes deux sur la base jetable `projetassos_acid_test`. Les barrières sont des verrous de ligne tenus par la connexion de préparation, avec attente d’un attendant visible dans `pg_locks`, sans délai arbitraire. Les médias sont écrits dans un volume temporaire.

| Scénario | Invariant vérifié en base et sur disque |
|---|---|
| Suppression d’un commentaire par son auteur | Contenu et auteur effacés, statut `DELETED_BY_AUTHOR`, aucune ligne `comment_edits`, aucun historique dans l’administration, réponses conservées |
| Même suppression en panne SQL | Commentaire et historique intacts |
| Suppression d’un compte | Commentaire conservé avec son texte, `user_id` nul, attribution « Utilisateur supprimé » |
| Deux modérations simultanées | Un succès et un `409`, un dossier, une notification, une trace |
| Deux publications simultanées | Un succès et un `409`, une seule version publique, une seule trace |
| Publication programmée contre corbeille | L’ordonnanceur ignore la ligne verrouillée ; article en corbeille, jamais publié |
| Échéance future, panne temporaire, reprise | Aucune publication prématurée ; publication unique après rétablissement |
| Carrousel modifié en concurrence | État final identique à l’une des deux sélections |
| GPX supprimé pendant l’enregistrement (deux ordres) | Référence et fichier conservés avec suppression refusée, ou suppression effective avec enregistrement refusé |
| Dossier supprimé pendant un import (deux ordres) | Média ramené à la racine, ou import refusé sans ligne ni fichier restant |
| Panne SQL après écriture complète du fichier | Ni ligne ni fichier restant |
| Concordance du volume de recette | Aucun orphelin ni référence manquante |
| Deux consommations simultanées d’un jeton | Un succès et un `400`, jeton consommé une fois, sessions révoquées, un seul nouveau mot de passe valide |
| Jeton expiré ; transaction de réinitialisation en panne | Refus ; mot de passe, jeton et sessions inchangés, puis réussite après rétablissement |

S’y ajoutent des tests unitaires :

- écriture durable : ordre du protocole, panne à l’écriture, au `fsync`, à la fermeture ou au `fsync` du répertoire, création exclusive, créations concurrentes, lien symbolique ;
- concordance : orphelins, fichiers récents, références manquantes, entrées ignorées, analyse concurrente ;
- journal de l’ordonnanceur ;
- cas Linux (lien, FIFO, `fsync` de répertoire), vérifiés dans un conteneur Node jetable.

## Risques résiduels

- Fichiers orphelins après une panne entre le commit et la suppression d’un ancien fichier : détectés, non supprimés.
- Durabilité matérielle des fichiers non démontrable par logiciel (cache du disque, virtualisation).
- Données personnelles éventuellement écrites dans le texte des commentaires d’un compte supprimé.
- Compteur d’échecs de publication en mémoire : remis à zéro au redémarrage.
- Fonctionnalité Prisma `partialIndexes` en préversion : à revérifier lors de chaque mise à jour de Prisma avec `npm run prisma:drift`.
- Conflits concurrents rares remontés en `409`, sans relance automatique.

## Contrôles sur le futur VPS

1. Vérifier que PostgreSQL garde `fsync = on` et `synchronous_commit = on`, et que le volume des médias est sur un système de fichiers journalisé.
2. Lancer la concordance des médias après le premier import réel, puis après chaque restauration.
3. Exécuter `npm run prisma:drift` sur une copie restaurée avant chaque montée de version comportant des migrations.
4. Surveiller dans les journaux de l’API le message « Une publication programmée n’a pas abouti ».
