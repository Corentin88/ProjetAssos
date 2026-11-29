-- Exécuté par projetassos_migrator après chaque `prisma migrate deploy` (service `migrate` de production).
-- Idempotent. Sans effet en développement, où le compte projetassos_app n'existe pas.
-- Couvre aussi les tables recréées par une restauration, que les droits par défaut ne rattrapent pas toujours.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'projetassos_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO projetassos_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO projetassos_app;
    -- L'historique des migrations n'appartient qu'au migrateur : l'API ne peut ni le lire ni le falsifier.
    REVOKE ALL ON TABLE public._prisma_migrations FROM projetassos_app;
    -- Aucun droit structurel résiduel, même accordé manuellement par erreur.
    REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM projetassos_app;
    REVOKE CREATE ON SCHEMA public FROM projetassos_app;
  END IF;
END
$$;
