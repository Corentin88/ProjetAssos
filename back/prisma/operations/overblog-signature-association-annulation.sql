-- Annulation de overblog-signature-association.sql : restaure les signatures sauvegardées.
--
-- Seules les versions encore signées « ASSOCIATION » et présentes dans la sauvegarde sont restaurées :
-- une signature modifiée depuis dans l'éditeur n'est pas écrasée. La table de sauvegarde est conservée ;
-- la supprimer ensuite, manuellement, une fois l'annulation vérifiée.
--
-- Utilisation :
--   simulation, toujours annulée :  psql -f overblog-signature-association-annulation.sql
--   application :                   psql -v apply=1 -f overblog-signature-association-annulation.sql

\set ON_ERROR_STOP on
\if :{?apply}
\else
  \set apply 0
\endif

BEGIN;
SET LOCAL lock_timeout = '10s';

DO $$
BEGIN
  PERFORM 1 FROM articles WHERE id IN (SELECT article_id FROM sauvegardes.signature_overblog) ORDER BY id FOR UPDATE;
END
$$;

\echo '--- Versions restaurées'
WITH restaurees AS (
  UPDATE article_versions v SET author_name_format = s.ancienne_signature
  FROM sauvegardes.signature_overblog s
  WHERE v.id = s.version_id AND v.author_name_format = 'ASSOCIATION'
  RETURNING v.id
)
SELECT count(*) AS versions FROM restaurees;

INSERT INTO activity_logs (user_id, action, target, target_id, description)
VALUES (NULL, 'UPDATE', 'ARTICLE', NULL, 'Annulation de la signature « CAPSC d''Arches » des archives Overblog (opération de données).');

\if :apply
  COMMIT;
  \echo 'Annulation appliquée.'
\else
  ROLLBACK;
  \echo 'Simulation terminée : transaction annulée, aucune donnée modifiée.'
\endif
