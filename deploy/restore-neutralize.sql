-- À exécuter une seule fois après `pg_restore`, avant le premier démarrage de l'API.
-- Compte : postgres (administration). Transaction unique : tout ou rien.
-- Effets, tous réversibles par une nouvelle connexion ou une nouvelle demande :
--   1. aucune session ni jeton de rafraîchissement issu de la sauvegarde n'est réutilisable ;
--   2. aucun lien d'invitation, de réinitialisation ou de changement d'adresse antérieur ne reste valable ;
--   3. une réponse au contact dont l'envoi SMTP était en cours est affichée comme incertaine,
--      pour qu'un administrateur vérifie avant tout renvoi.
\set ON_ERROR_STOP on
BEGIN;

UPDATE sessions SET revoked_at = now() WHERE revoked_at IS NULL;
UPDATE refresh_tokens SET revoked_at = now() WHERE revoked_at IS NULL AND consumed_at IS NULL;
UPDATE account_tokens SET revoked_at = now() WHERE revoked_at IS NULL AND consumed_at IS NULL;
UPDATE contact_replies SET status = 'UNCERTAIN' WHERE status = 'PENDING';

-- Bilan à conserver dans le registre d'exploitation de la restauration.
SELECT
  (SELECT count(*) FROM users) AS comptes,
  (SELECT count(*) FROM users WHERE role = 'ADMIN' AND status = 'ACTIVE' AND NOT password_setup_pending) AS administrateurs_actifs,
  (SELECT count(*) FROM contact_replies WHERE status = 'UNCERTAIN') AS reponses_a_verifier,
  (SELECT max(created_at) FROM activity_logs) AS derniere_entree_journal;

COMMIT;
