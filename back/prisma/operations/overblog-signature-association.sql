-- Opération de données V1.1 : signer « CAPSC d'Arches » les archives importées depuis Overblog.
--
-- Distincte des migrations Prisma (dossier non lu par `prisma migrate`) : elle n'est jamais appliquée
-- automatiquement. Prérequis : migration 20261218000200_association_editor_signature appliquée.
--
-- Critères de sélection (tous requis) :
--   1. article sans compte rédacteur (user_id NULL) et publié ;
--   2. identifiant UUID version 5 : l'import l'a calculé de façon déterministe ; l'application ne crée
--      que des UUID version 4 (gen_random_uuid, randomUUID) ;
--   3. slug terminé par ce même identifiant : forme propre à l'import (l'application ajoute un UUID
--      aléatoire distinct de l'identifiant) ;
--   4. aucune création journalisée (activity_logs CREATE) : l'article n'a pas été rédigé dans l'application ;
--   5. toutes ses versions signées FULL ou sans signature : aucun choix éditorial explicite n'est écrasé.
--
-- Seule la colonne article_versions.author_name_format change. Contenus, dates (updated_at compris),
-- slugs, statuts, versions, blocs, médias, catégories, tags et commentaires restent identiques : aucune
-- publication n'est déclenchée, ni par conséquent aucun envoi d'une future lettre d'information.
--
-- Utilisation (compte propriétaire du schéma ou administrateur PostgreSQL), après une sauvegarde complète :
--   simulation, toujours annulée :  psql -v expected=<N> -f overblog-signature-association.sql
--   application :                   psql -v expected=<N> -v apply=1 -f overblog-signature-association.sql
-- <N> est le nombre d'articles annoncé par la simulation. Tout écart annule la transaction entière.
-- Annulation après application : overblog-signature-association-annulation.sql.

\set ON_ERROR_STOP on
\if :{?expected}
\else
  \echo 'Indiquez le nombre attendu d''articles : -v expected=<N>.'
  \quit
\endif
\if :{?apply}
\else
  \set apply 0
\endif
\set QUIET on

BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '5min';
SELECT set_config('overblog.expected', :'expected', true);

-- Sélection des archives.
CREATE TEMP TABLE overblog_cible ON COMMIT DROP AS
SELECT a.id
FROM articles a
WHERE a.user_id IS NULL
  AND a.status = 'PUBLISHED'
  AND substr(a.id::text, 15, 1) = '5'
  AND right(a.slug, 36) = a.id::text
  AND NOT EXISTS (
    SELECT 1 FROM activity_logs l WHERE l.target = 'ARTICLE' AND l.target_id = a.id AND l.action = 'CREATE'
  )
  AND EXISTS (SELECT 1 FROM article_versions v WHERE v.article_id = a.id AND v.kind = 'PUBLISHED')
  AND NOT EXISTS (
    SELECT 1 FROM article_versions v
    WHERE v.article_id = a.id AND v.author_name_format IS NOT NULL AND v.author_name_format <> 'FULL'
  );

-- Verrou des articles ciblés, dans un ordre stable : aucune modification concurrente pendant l'opération.
DO $$
BEGIN
  PERFORM 1 FROM articles WHERE id IN (SELECT id FROM overblog_cible) ORDER BY id FOR UPDATE;
END
$$;

-- Empreinte de tout ce qui doit rester identique (tout sauf la signature des versions ciblées).
CREATE TEMP TABLE overblog_empreinte ON COMMIT DROP AS
SELECT
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM articles t) AS articles,
  (SELECT md5(string_agg((t.id, t.article_id, t.kind, t.title, t.editorial_date, t.cover_media_id,
     t.created_at, t.updated_at)::text, '|' ORDER BY t.id)) FROM article_versions t) AS versions,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM article_blocks t) AS blocs,
  (SELECT count(*) FROM article_block_images) AS images,
  (SELECT count(*) FROM article_block_documents) AS documents,
  (SELECT count(*) FROM article_categories) AS categories,
  (SELECT count(*) FROM article_tags) AS tags,
  (SELECT count(*) FROM comments) AS commentaires,
  (SELECT count(*) FROM notifications) AS notifications,
  (SELECT count(*) FROM article_versions v WHERE v.article_id NOT IN (SELECT id FROM overblog_cible)
     AND v.author_name_format IS NOT DISTINCT FROM 'ASSOCIATION') AS autres_associations;

\echo '--- Archives sélectionnées'
SELECT count(*) AS articles,
  (SELECT count(*) FROM article_versions v WHERE v.article_id IN (SELECT id FROM overblog_cible)) AS versions,
  min(a.published_at) AS plus_ancienne, max(a.published_at) AS plus_recente
FROM articles a WHERE a.id IN (SELECT id FROM overblog_cible);
\echo '--- Répartition par année de publication'
SELECT extract(year FROM a.published_at)::int AS annee, count(*) AS articles
FROM articles a WHERE a.id IN (SELECT id FROM overblog_cible) GROUP BY 1 ORDER BY 1;
\echo '--- Articles sans compte rédacteur NON retenus (à examiner, jamais modifiés ici)'
SELECT a.id, a.slug, a.status FROM articles a
WHERE a.user_id IS NULL AND a.id NOT IN (SELECT id FROM overblog_cible) ORDER BY a.created_at LIMIT 50;

-- Sauvegarde ciblée, conservée après validation pour permettre l'annulation. Elle est rangée hors du
-- schéma public géré par Prisma : sinon `prisma migrate` la verrait comme une dérive du schéma.
CREATE SCHEMA IF NOT EXISTS sauvegardes;
CREATE TABLE IF NOT EXISTS sauvegardes.signature_overblog (
  version_id UUID PRIMARY KEY,
  article_id UUID NOT NULL,
  ancienne_signature article_signature,
  sauvegarde_le TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO sauvegardes.signature_overblog (version_id, article_id, ancienne_signature)
SELECT v.id, v.article_id, v.author_name_format
FROM article_versions v WHERE v.article_id IN (SELECT id FROM overblog_cible)
ON CONFLICT (version_id) DO NOTHING;

-- Attribution : seule la signature change ; updated_at n'est pas modifié (aucune nouvelle publication).
UPDATE article_versions SET author_name_format = 'ASSOCIATION'
WHERE article_id IN (SELECT id FROM overblog_cible);

INSERT INTO activity_logs (user_id, action, target, target_id, description)
SELECT NULL, 'UPDATE', 'ARTICLE', NULL,
  format('Signature « CAPSC d''Arches » appliquée à %s archives Overblog (opération de données, sans publication).', count(*))
FROM overblog_cible;

-- Contrôles d'intégrité : toute différence annule la transaction.
DO $$
DECLARE
  expected INTEGER := current_setting('overblog.expected')::int;
  selected INTEGER := (SELECT count(*) FROM overblog_cible);
  before overblog_empreinte;
  after overblog_empreinte;
BEGIN
  IF selected <> expected THEN
    RAISE EXCEPTION 'Écart : % archives sélectionnées pour % attendues. Aucune modification.', selected, expected;
  END IF;
  IF EXISTS (SELECT 1 FROM article_versions v WHERE v.article_id IN (SELECT id FROM overblog_cible)
      AND v.author_name_format IS DISTINCT FROM 'ASSOCIATION') THEN
    RAISE EXCEPTION 'Une version ciblée n''a pas reçu la signature de l''association.';
  END IF;
  SELECT * INTO before FROM overblog_empreinte;
  SELECT
    (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM articles t),
    (SELECT md5(string_agg((t.id, t.article_id, t.kind, t.title, t.editorial_date, t.cover_media_id,
       t.created_at, t.updated_at)::text, '|' ORDER BY t.id)) FROM article_versions t),
    (SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) FROM article_blocks t),
    (SELECT count(*) FROM article_block_images),
    (SELECT count(*) FROM article_block_documents),
    (SELECT count(*) FROM article_categories),
    (SELECT count(*) FROM article_tags),
    (SELECT count(*) FROM comments),
    (SELECT count(*) FROM notifications),
    (SELECT count(*) FROM article_versions v WHERE v.article_id NOT IN (SELECT id FROM overblog_cible)
       AND v.author_name_format IS NOT DISTINCT FROM 'ASSOCIATION')
  INTO after;
  IF after IS DISTINCT FROM before THEN
    RAISE EXCEPTION 'Contrôle d''intégrité en échec : une donnée autre que la signature a changé.';
  END IF;
  RAISE NOTICE 'Contrôles réussis : % archives signées « CAPSC d''Arches ».', selected;
END
$$;

\if :apply
  COMMIT;
  \echo 'Opération appliquée.'
\else
  ROLLBACK;
  \echo 'Simulation terminée : transaction annulée, aucune donnée modifiée.'
\endif
