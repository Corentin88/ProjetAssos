#!/usr/bin/env bash
# Sauvegarde vérifiée de ProjetAssos : dump PostgreSQL complet et archive des fichiers indispensables.
#
#   BACKUP_DIR=/srv/projetassos-backups bash deploy/backup.sh [--manual | --daily]
#
#   --manual (défaut) : sauvegarde « manuelle », jamais supprimée par le script (avant une mise à jour…).
#   --daily           : sauvegarde de la rotation quotidienne, lancée par le planificateur. L'ancienne
#                       sauvegarde quotidienne n'est supprimée qu'après publication de la nouvelle et retour
#                       de l'API à l'état sain.
#
# Résultat : BACKUP_DIR/projetassos-<daily|manual>-<AAAAMMJJTHHMMSSZ>-<suffixe>/ avec db.dump,
# media.tar.gz, manifest.json et SHA256SUMS. Les fichiers latest-daily et latest-manual donnent le nom
# du dernier dossier valide de chaque type (pour une copie externe). Les dossiers d'un autre format
# (anciennes sauvegardes, copies manuelles) ne sont jamais modifiés.
#
# Codes de sortie : 0 succès ; 1 échec, aucune nouvelle sauvegarde et aucune suppression ; 2 usage ou
# configuration refusés ; 3 autre opération de maintenance en cours ; 4 sauvegarde publiée mais API non
# revenue à l'état sain (rotation non effectuée).
set -euo pipefail
umask 077
log_tag=sauvegarde
# shellcheck source=deploy/common.sh
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"

kind=manual
case "$#:${1-}" in
  0: | 1:--manual) ;;
  1:--daily) kind=daily ;;
  *) refuse 'Usage : BACKUP_DIR=/chemin/absolu bash deploy/backup.sh [--manual | --daily]' ;;
esac

[[ -n ${BACKUP_DIR-} ]] || refuse 'Définissez BACKUP_DIR avec un répertoire privé hors dépôt.'
[[ $BACKUP_DIR == /* ]] || refuse 'BACKUP_DIR doit être un chemin absolu.'
[[ -d $BACKUP_DIR && ! -L $BACKUP_DIR ]] || refuse 'BACKUP_DIR doit être un répertoire existant (pas un lien symbolique).'
destination=$(cd -- "$BACKUP_DIR" && pwd -P)
case "$destination/" in
  "$root/"*) refuse 'Le répertoire de sauvegarde doit être hors du dépôt.' ;;
esac
if [[ $(stat -c %a -- "$destination") != 700 || ! -O "$destination" ]]; then
  refuse 'Le répertoire doit appartenir à votre compte et être en mode 0700.'
fi

# Nom du projet Compose : la production par défaut, un autre nom pour un hôte de récupération ou une recette.
project=${PROD_COMPOSE_PROJECT:-projetassos-production}
compose_setup
maintenance_lock
exec 9>"$destination/.backup.lock"
flock -n 9 || { error 'Une sauvegarde est déjà en cours dans ce répertoire.'; exit 3; }

# Supprime un dossier de sauvegarde seulement s'il ne contient que des fichiers ordinaires produits par
# ce script ; sinon il est conservé intact. Aucune suppression récursive.
remove_backup_dir() {
  local entry
  while IFS= read -r -d '' entry; do
    case ${entry##*/} in
      db.dump | media.tar.gz | manifest.json | SHA256SUMS) [[ -f $entry && ! -L $entry ]] || return 1 ;;
      *) return 1 ;;
    esac
  done < <(find "$1" -mindepth 1 -maxdepth 1 -print0)
  rm -f -- "$1/db.dump" "$1/media.tar.gz" "$1/manifest.json" "$1/SHA256SUMS"
  rmdir -- "$1"
}

# Verrou détenu : un dossier provisoire restant provient d'une exécution tuée (coupure, SIGKILL).
shopt -s nullglob
for stale in "$destination"/.projetassos-????????; do
  [[ -d $stale && ! -L $stale && -O $stale ]] || continue
  if remove_backup_dir "$stale"; then
    log "Dossier provisoire abandonné supprimé : ${stale##*/}"
  else
    error "Dossier provisoire abandonné non vide, conservé : ${stale##*/}"
  fi
done
shopt -u nullglob

step='préparation'
pending=$(mktemp -d "$destination/.projetassos-XXXXXXXX")
restart_api=0
finish() {
  local status=$?
  trap - EXIT
  if (( restart_api )); then
    log "Relance de l'API après interruption."
    dc start back >/dev/null || { error "Relance de l'API en échec : la démarrer manuellement."; status=1; }
  fi
  if [[ -n $pending && -d $pending ]] && ! remove_backup_dir "$pending"; then
    error "Dossier provisoire non supprimé : $pending"
  fi
  rm -f -- "$destination/.latest-$kind.tmp"
  if (( status != 0 && status != 4 )); then
    error "Échec à l'étape « $step » (code $status). Aucune sauvegarde existante n'a été supprimée."
  fi
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

started=$SECONDS
log "Début de la sauvegarde $kind du projet $project."
step='lecture de la configuration PostgreSQL'
db_name=$(database_name)

# L'API est l'unique écrivain de la base et des médias ; elle publie aussi des articles en arrière-plan.
step="arrêt de l'API"
api_was_running=0
if [[ -n $(dc ps --status running -q back) ]]; then
  api_was_running=1
  restart_api=1
  api_stopped_at=$SECONDS
  dc stop --timeout 30 back >/dev/null
  log 'API arrêtée.'
else
  log "API déjà arrêtée : elle ne sera pas redémarrée."
fi

# Aucun autre conteneur ne doit écrire pendant la capture : ni montage du volume des médias
# (commande ponctuelle de l'API, recette), ni migration, ni autre client connecté à la base.
step='contrôle des écrivains'
if [[ -n $(running_containers --filter "volume=${project}_media_storage") ]]; then
  error 'Un conteneur utilise encore le volume des médias.'
  exit 1
fi
if [[ -n $(running_containers --filter label=com.docker.compose.service=migrate) ]]; then
  error 'Une migration est en cours.'
  exit 1
fi
other_clients=1
for _ in {1..15}; do
  other_clients=$(psql_admin "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()
    AND pid <> pg_backend_pid() AND backend_type = 'client backend'")
  [[ $other_clients == 0 ]] && break
  sleep 1
done
if [[ $other_clients != 0 ]]; then
  error "$other_clients autre(s) connexion(s) à la base : fermer les sessions psql ou outils avant la sauvegarde."
  exit 1
fi

created_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
step='dump PostgreSQL'
dc exec -T db pg_dump -U postgres -d "$db_name" --format=custom --no-owner --no-privileges >"$pending/db.dump"
step='archive des fichiers'
# Les déclinaisons d'images (content-variants) sont des fichiers dérivés : exclues, puis régénérées à la demande.
dc run --rm --no-deps -T --entrypoint tar back -czf - --exclude=./content-variants -C /app/storage . >"$pending/media.tar.gz"
step='lecture des métadonnées'
server_version=$(psql_admin 'SHOW server_version')
server_version_num=$(psql_admin 'SHOW server_version_num')
last_migration=$(psql_admin "SELECT coalesce(max(migration_name), '') FROM _prisma_migrations
  WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL")
applied_migrations=$(psql_admin "SELECT count(*) FROM _prisma_migrations
  WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL")

# Capture terminée : l'API repart pendant les vérifications, qui ne lisent que les fichiers produits.
if (( restart_api )); then
  step="relance de l'API"
  dc start back >/dev/null
  restart_api=0
fi

step='vérification du dump PostgreSQL'
# Lecture intégrale (tous les blocs de données sont décompressés), sans aucune écriture en base.
dc exec -T db pg_restore --file=/dev/null <"$pending/db.dump"
step="vérification de l'archive des fichiers"
listing=$(tar -tvzf "$pending/media.tar.gz")
if grep -qv '^[-d]' <<<"$listing"; then
  error "L'archive contient une entrée qui n'est ni un fichier ni un répertoire."
  exit 1
fi
media_entries=$(wc -l <<<"$listing")

step='écriture du manifeste'
# Valeurs contrôlées avant insertion dans le JSON (aucun guillemet ni caractère d'échappement possible).
version_pattern='^[0-9A-Za-z .()+~_-]+$'
[[ $server_version =~ $version_pattern && $server_version_num =~ ^[0-9]+$ ]]
[[ $last_migration =~ ^[0-9A-Za-z_]+$ && $applied_migrations =~ ^[0-9]+$ ]]
app_version=null
version=$(sed -n 's/^  "version": "\([0-9A-Za-z.+-]*\)",$/\1/p' "$root/back/package.json")
[[ -z $version ]] || app_version="\"$version\""
commit=null
worktree_modified=null
if head=$(git -C "$root" rev-parse --verify -q HEAD 2>/dev/null) && [[ $head =~ ^[0-9a-f]{40}$ ]]; then
  commit="\"$head\""
  worktree_modified=false
  [[ -z $(git -C "$root" status --porcelain --untracked-files=no 2>/dev/null) ]] || worktree_modified=true
fi
# Ni donnée personnelle ni secret : uniquement des versions, des tailles et des dates.
cat >"$pending/manifest.json" <<JSON
{
  "format": "projetassos-backup",
  "formatVersion": 1,
  "kind": "$kind",
  "createdAt": "$created_at",
  "application": {
    "version": $app_version,
    "commit": $commit,
    "worktreeModified": $worktree_modified
  },
  "postgresql": {
    "serverVersion": "$server_version",
    "serverVersionNum": $server_version_num,
    "lastMigration": "$last_migration",
    "appliedMigrations": $applied_migrations
  },
  "excluded": ["content-variants"],
  "files": {
    "db.dump": { "bytes": $(stat -c %s -- "$pending/db.dump") },
    "media.tar.gz": { "bytes": $(stat -c %s -- "$pending/media.tar.gz"), "entries": $media_entries }
  }
}
JSON

step='empreintes SHA-256'
(cd -- "$pending" && sha256sum db.dump media.tar.gz manifest.json >SHA256SUMS && sha256sum -c --strict --quiet SHA256SUMS)
sync -f "$pending/SHA256SUMS"

step='publication'
stamp=$(date -u +%Y%m%dT%H%M%SZ)
name="projetassos-$kind-$stamp-${pending##*-}"
mv -T -- "$pending" "$destination/$name"
pending=''
# Pointeur atomique vers le dernier dossier valide de ce type.
printf '%s\n' "$name" >"$destination/.latest-$kind.tmp"
mv -f -T -- "$destination/.latest-$kind.tmp" "$destination/latest-$kind"
sync -f "$destination/latest-$kind"
log "Sauvegarde vérifiée et publiée : $destination/$name ($(du -sh -- "$destination/$name" | cut -f1))."

if (( api_was_running )); then
  step="retour de l'API à l'état sain"
  container=$(dc ps -q back)
  health=''
  for _ in $(seq "${BACKUP_API_HEALTH_TIMEOUT:-180}"); do
    health=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$container")
    [[ $health == healthy ]] && break
    sleep 1
  done
  if [[ $health != healthy ]]; then
    error "API non revenue à l'état sain ($health) : sauvegarde publiée, rotation non effectuée, ancienne sauvegarde conservée."
    exit 4
  fi
  log "API de nouveau saine ; indisponibilité : $(( SECONDS - api_stopped_at )) s."
fi

# Rotation : seuls les dossiers quotidiens de ce format, plus anciens et marqués « daily » par leur
# manifeste, sont supprimés. Sauvegardes manuelles, anciens formats et dossiers inattendus sont conservés.
if [[ $kind == daily ]]; then
  step='rotation quotidienne'
  shopt -s nullglob
  for old in "$destination"/projetassos-daily-*; do
    old_name=${old##*/}
    [[ $old_name != "$name" ]] || continue
    if [[ ! $old_name =~ ^projetassos-daily-[0-9]{8}T[0-9]{6}Z-[A-Za-z0-9]{8}$ || -L $old || ! -d $old || ! -O $old ]]; then
      log "Conservé (hors rotation) : $old_name"
    elif [[ ! $old_name < $name ]]; then
      log "Conservé (plus récent que la nouvelle sauvegarde) : $old_name"
    elif ! grep -qx '  "kind": "daily",' "$old/manifest.json" 2>/dev/null; then
      log "Conservé (manifeste quotidien absent) : $old_name"
    elif remove_backup_dir "$old"; then
      log "Ancienne sauvegarde quotidienne supprimée : $old_name"
    else
      error "Ancienne sauvegarde quotidienne non vide, conservée : $old_name"
    fi
  done
  shopt -u nullglob
fi

log "Sauvegarde $kind terminée en $(( SECONDS - started )) s."
