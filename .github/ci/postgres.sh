#!/usr/bin/env bash
set -euo pipefail

container=${1:?Indiquer le conteneur PostgreSQL temporaire}
port=${2:?Indiquer le port PostgreSQL temporaire}
: "${APP_DB_PASSWORD:?}" "${MIGRATOR_DB_PASSWORD:?}"

# Suites PostgreSQL isolées (back/test/*-postgres.e2e-spec.ts).
# Chaque suite a SA base jetable, créée ici et migrée comme en production, puis reçoit son URL par
# PROJETASSOS_<VARIABLE>_TEST_DATABASE_URL (compte API restreint). Sans cette variable, la suite est ignorée ;
# avec une autre base que la sienne sur 127.0.0.1, elle refuse de s'exécuter : aucune suite ne peut
# écrire dans une base de développement. Ajouter une suite = ajouter une ligne au tableau BASES ci-dessous.
# Les variables *_FIXTURE_DATABASE_URL donnent le compte propriétaire du schéma aux suites qui installent
# des déclencheurs de test (injection de pannes).

cd "$(dirname "$0")/../../back"

# Évite d'exécuter la préparation sur un service de développement ou de production.
docker exec "$container" sh -ec 'test "$POSTGRES_DB" = projetassos_ci'
[[ "$port" =~ ^[0-9]+$ ]]

suites=()
while read -r suite variable database <&3; do
  printf '\nPréparation de %s\n' "$suite"
  docker exec "$container" createdb -U postgres "$database"
  docker exec -i -e "POSTGRES_DB=$database" "$container" sh < ../deploy/postgres-init.sh

  migrator_url="postgresql://projetassos_migrator:$MIGRATOR_DB_PASSWORD@127.0.0.1:$port/$database"
  app_url="postgresql://projetassos_app:$APP_DB_PASSWORD@127.0.0.1:$port/$database"
  DATABASE_URL="$migrator_url" npm exec -- prisma migrate deploy --config prisma7.config.ts
  DATABASE_URL="$migrator_url" npm exec -- prisma db execute --config prisma7.config.ts --file prisma/app-privileges.sql

  # Contrôle les droits effectifs (y compris les droits hérités) avec le compte API.
  docker exec -i -e "PGPASSWORD=$APP_DB_PASSWORD" "$container" \
    psql -X -w -v ON_ERROR_STOP=1 -h 127.0.0.1 -U projetassos_app -d "$database" <<'SQL'
DO $$
BEGIN
  IF current_user <> 'projetassos_app'
    OR EXISTS (SELECT FROM pg_roles WHERE rolname = current_user
      AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls))
    OR pg_has_role(current_user, 'projetassos_migrator', 'MEMBER')
    OR NOT has_schema_privilege('public', 'USAGE')
    OR has_schema_privilege('public', 'CREATE')
    OR has_database_privilege(current_database(), 'CREATE, TEMPORARY')
    OR has_table_privilege('public._prisma_migrations',
      'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
    OR EXISTS (
      SELECT FROM pg_tables t
      CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p(droit)
      WHERE t.schemaname = 'public' AND t.tablename <> '_prisma_migrations'
      AND (t.tableowner <> 'projetassos_migrator'
        OR NOT has_table_privilege(format('%I.%I', t.schemaname, t.tablename), p.droit)
        OR has_table_privilege(format('%I.%I', t.schemaname, t.tablename),
          'TRUNCATE, REFERENCES, TRIGGER, MAINTAIN'))
    )
    OR EXISTS (
      SELECT FROM pg_sequences s
      WHERE s.schemaname = 'public'
      AND (NOT has_sequence_privilege(format('%I.%I', s.schemaname, s.sequencename), 'USAGE')
        OR NOT has_sequence_privilege(format('%I.%I', s.schemaname, s.sequencename), 'SELECT')
        OR has_sequence_privilege(format('%I.%I', s.schemaname, s.sequencename), 'UPDATE'))
    )
  THEN
    RAISE EXCEPTION 'Privilèges PostgreSQL inattendus dans %', current_database();
  END IF;
END
$$;
SQL

  export "PROJETASSOS_${variable}_TEST_DATABASE_URL=$app_url"
  case "$variable" in
    ACID|CONTACT_REPLY) export "PROJETASSOS_${variable}_FIXTURE_DATABASE_URL=$migrator_url" ;;
  esac
  suites+=("test/$suite.e2e-spec.ts")
done 3<<'BASES'
admin-operations-postgres ADMIN_OPERATIONS projetassos_admin_operations_test
account-transitions-postgres ACCOUNT_TRANSITIONS projetassos_account_transitions_test
admin-statistics-postgres STATISTICS projetassos_statistics_test
articles-admin-postgres ARTICLES_ADMIN projetassos_articles_admin_test
acid-postgres ACID projetassos_acid_test
association-editor-postgres ASSOCIATION projetassos_association_test
page-texts-postgres PAGE_TEXTS projetassos_page_texts_test
newsletter-postgres NEWSLETTER projetassos_newsletter_test
contact-reply-postgres CONTACT_REPLY projetassos_contact_reply_test
decorations-postgres DECORATIONS projetassos_decorations_test
media-names-postgres MEDIA_NAMES projetassos_media_names_test
media-replace-postgres MEDIA_REPLACE projetassos_media_replace_test
notifications-postgres NOTIFICATIONS projetassos_notifications_test
password-reset-postgres PASSWORD_RESET projetassos_password_reset_test
pdf-postgres PDF projetassos_pdf_diagnostic
session-policy-postgres SESSION_POLICY projetassos_session_policy_test
public-content-volume-postgres VOLUME projetassos_volume_test
BASES

npm run test:e2e -- "${suites[@]}" \
  --reporter=default --reporter=json --reporter=blob \
  --outputFile.json=coverage/rapports/postgres.json --outputFile.blob=coverage/blobs/postgres.json \
  --coverage --coverage.include='src/**/*.ts' --coverage.reporter=json \
  --coverage.reportsDirectory=coverage/brut/postgres --coverage.reportOnFailure
