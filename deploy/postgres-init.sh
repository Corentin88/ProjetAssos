#!/bin/sh
# Initialisation exécutée par l'image postgres (compte superutilisateur `postgres`) au premier démarrage.
# Trois comptes distincts :
# - postgres             : administration du cluster, sauvegarde et restauration ; jamais utilisé par l'application ;
# - projetassos_migrator : propriétaire de la base et du schéma, exécute uniquement `prisma migrate deploy` ;
# - projetassos_app      : compte de NestJS, limité à la lecture et l'écriture des lignes, sans DDL.
# Le script est idempotent : il peut être rejoué pour une autre base (recette) sur le même cluster.
(
  set -eu
  for name in APP_DB_PASSWORD MIGRATOR_DB_PASSWORD; do
    eval "value=\${$name:-}"
    case "$value" in
      ''|*[!0-9a-fA-F]*) printf '%s doit être hexadécimal.\n' "$name" >&2; exit 1 ;;
    esac
    if [ "${#value}" -lt 32 ]; then
      printf '%s doit contenir au moins 32 caractères.\n' "$name" >&2
      exit 1
    fi
  done
  if [ "$APP_DB_PASSWORD" = "$MIGRATOR_DB_PASSWORD" ]; then
    printf '%s\n' 'APP_DB_PASSWORD et MIGRATOR_DB_PASSWORD doivent être différents.' >&2
    exit 1
  fi

  psql -X --set=ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
    --set=db="$POSTGRES_DB" <<'SQL'
\getenv app_password APP_DB_PASSWORD
\getenv migrator_password MIGRATOR_DB_PASSWORD

-- Aucun des deux comptes ne peut créer de rôle, de base, contourner la RLS ni répliquer.
SELECT format('CREATE ROLE projetassos_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L', :'migrator_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'projetassos_migrator') \gexec
SELECT format('CREATE ROLE projetassos_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT CONNECTION LIMIT 40 PASSWORD %L', :'app_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'projetassos_app') \gexec

-- Le migrateur possède la base ; PostgreSQL 15+ lui confie ainsi le schéma public (pg_database_owner).
ALTER DATABASE :"db" OWNER TO projetassos_migrator;
ALTER SCHEMA public OWNER TO projetassos_migrator;
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO projetassos_app;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO projetassos_app;

-- Droits sur les tables et séquences créées ensuite par les migrations du migrateur.
ALTER DEFAULT PRIVILEGES FOR ROLE projetassos_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO projetassos_app;
ALTER DEFAULT PRIVILEGES FOR ROLE projetassos_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO projetassos_app;
-- Les fonctions de déclencheur restent exécutables par le seul compte applicatif.
ALTER DEFAULT PRIVILEGES FOR ROLE projetassos_migrator REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE projetassos_migrator IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO projetassos_app;
SQL
)
