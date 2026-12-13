#!/bin/sh
# Exécuté une seule fois, à la création du cluster E2E, après deploy/postgres-init.sh.
# Le commentaire de la base lie celle-ci à l'identifiant aléatoire de l'environnement (e2e/.state/e2e.env) :
# le seed refuse toute base qui ne porte pas exactement ce marqueur, même si son nom paraît correct.
set -eu
if [ "$POSTGRES_DB" != projetassos_e2e ]; then
  echo "Marqueur E2E refusé : base $POSTGRES_DB inattendue." >&2
  exit 1
fi
case "$E2E_ENV_ID" in
  *[!0-9a-f-]*|'') echo "E2E_ENV_ID invalide." >&2; exit 1 ;;
esac
psql -X --set=ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  --set=marker="projetassos-e2e:$E2E_ENV_ID" <<'SQL'
COMMENT ON DATABASE projetassos_e2e IS :'marker';
SQL
