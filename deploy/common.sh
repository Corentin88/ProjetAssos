# Fonctions partagées par deploy/backup.sh et deploy/restore.sh. Fichier sourcé, jamais exécuté seul.
# Aucune fonction n'affiche le contenu du fichier de variables : il est seulement transmis à Docker Compose.
# shellcheck shell=bash
# Variables fournies par le script appelant : project (projet Compose) et db_name (base PostgreSQL).
# shellcheck disable=SC2154

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
log_tag=${log_tag:-projetassos}

log() { printf '%s [%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$log_tag" "$*"; }
error() { printf '%s [%s] ERREUR : %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$log_tag" "$*" >&2; }
# Refus avant toute action : configuration, usage ou destination non conformes.
refuse() { error "$*"; exit 2; }

# Commande Compose du projet ciblé. PROD_COMPOSE_FILES (liste séparée par « : », chemins relatifs au dépôt
# ou absolus) sert uniquement à superposer un fichier de recette ; la production n'utilise que
# compose.production.yaml.
compose_setup() {
  env_file=${PROD_ENV_FILE:-"$root/.env.production"}
  [[ -r $env_file ]] || refuse "Fichier de variables illisible : $env_file"
  [[ $project =~ ^[a-z0-9][a-z0-9_-]*$ ]] || refuse "Nom de projet Compose invalide : $project"
  compose_args=(-p "$project" --project-directory "$root" --env-file "$env_file")
  local files file
  IFS=: read -r -a files <<<"${PROD_COMPOSE_FILES:-compose.production.yaml}"
  for file in "${files[@]}"; do
    [[ $file == /* ]] || file="$root/$file"
    [[ -f $file ]] || refuse "Fichier Compose introuvable : $file"
    compose_args+=(-f "$file")
  done
}
dc() { docker compose "${compose_args[@]}" "$@"; }

# Verrou de maintenance par projet Compose, partagé par la sauvegarde et la restauration. Une migration
# manuelle peut le prendre aussi : flock -n /run/lock/projetassos-<projet>.lock docker compose … run migrate.
maintenance_lock() {
  local directory=${PROJETASSOS_LOCK_DIR:-/run/lock}
  [[ -d $directory && -w $directory ]] || refuse "Répertoire de verrou inutilisable : $directory (PROJETASSOS_LOCK_DIR)"
  maintenance_lock_file="$directory/projetassos-$project.lock"
  exec 8>"$maintenance_lock_file"
  if ! flock -n 8; then
    error "Une autre opération de maintenance (sauvegarde, restauration ou migration) est en cours sur $project."
    exit 3
  fi
}

# Conteneurs en cours d'exécution du projet pour un filtre Docker donné (service, volume…).
running_containers() {
  docker ps -q --filter "label=com.docker.compose.project=$project" "$@"
}

# Nom de la base, lu dans la configuration du conteneur PostgreSQL (projetassos en production).
database_name() {
  local name
  name=$(dc exec -T db printenv POSTGRES_DB)
  [[ $name =~ ^[a-z_][a-z0-9_]*$ ]] || { error "Nom de base PostgreSQL inattendu."; return 1; }
  printf '%s' "$name"
}

# Requête d'administration en lecture, résultat brut (une valeur par ligne).
psql_admin() {
  dc exec -T db psql -XAt -v ON_ERROR_STOP=1 -U postgres -d "$db_name" -c "$1"
}
