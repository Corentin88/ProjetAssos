#!/usr/bin/env bash
# Restauration d'une sauvegarde ProjetAssos vers une destination Compose VIDE : hôte neuf ou projet dédié.
# Procédure et précautions : deploy/README.md, section « Restauration ».
#
#   bash deploy/restore.sh --project projetassos-production /srv/projetassos-backups/projetassos-daily-…
#
# Le projet est obligatoire et n'a pas de valeur par défaut. Aucune option ne permet d'écraser une base ou
# un stockage non vides : pour recommencer, supprimer d'abord la destination de récupération concernée.
# Les images doivent être construites au préalable (dc --profile operations build …).
#
# La newsletter doit être désactivée (NEWSLETTER_ENABLED vide ou false) : sinon la restauration est refusée.
#
# Codes de sortie : 0 succès, services démarrés et sains ; 1 échec avant toute écriture (destination
# intacte) ; 2 refus (usage, sauvegarde invalide ou incompatible, destination non vide) ; 3 autre opération
# de maintenance en cours ; 4 échec après le début de l'écriture : destination partiellement restaurée,
# laissée arrêtée, inutilisable et à recréer.
set -euo pipefail
umask 077
log_tag=restauration
# shellcheck source=deploy/common.sh
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"

usage='Usage : bash deploy/restore.sh --project NOM_COMPOSE /chemin/absolu/vers/projetassos-<type>-<horodatage>-<suffixe>'
project=''
backup_arg=''
while (( $# )); do
  case $1 in
    --project) (( $# >= 2 )) || refuse "$usage"; project=$2; shift 2 ;;
    -*) refuse "$usage" ;;
    *) [[ -z $backup_arg ]] || refuse "$usage"; backup_arg=$1; shift ;;
  esac
done
[[ -n $project && -n $backup_arg ]] || refuse "$usage"

# Marqueur déposé dans le stockage pendant l'écriture, retiré seulement après tous les contrôles.
incomplete_marker=.restauration-incomplete
required_files=(db.dump media.tar.gz SHA256SUMS)

# --- 1. Sauvegarde : chemin, contenu, empreintes et archive, sans rien écrire. ---------------------------
[[ $backup_arg == /* ]] || refuse 'Le chemin de la sauvegarde doit être absolu.'
[[ -d $backup_arg && ! -L $backup_arg ]] || refuse "Sauvegarde introuvable (ou lien symbolique) : $backup_arg"
backup=$(cd -- "$backup_arg" && pwd -P)
[[ ${backup##*/} =~ ^projetassos-((daily|manual)-)?[0-9]{8}T[0-9]{6}Z-[A-Za-z0-9]{8}$ ]] \
  || refuse "Nom de dossier de sauvegarde inattendu : ${backup##*/}"
expected=("${required_files[@]}")
[[ -e $backup/manifest.json ]] && expected+=(manifest.json)
while IFS= read -r -d '' entry; do
  name=${entry##*/}
  [[ " ${expected[*]} " == *" $name "* ]] || refuse "Fichier inattendu dans la sauvegarde : $name"
done < <(find "$backup" -mindepth 1 -maxdepth 1 -print0)
for name in "${expected[@]}"; do
  [[ -f $backup/$name && ! -L $backup/$name ]] || refuse "Sauvegarde incomplète : $name absent ou invalide."
done

# SHA256SUMS doit couvrir exactement les fichiers présents, une fois chacun.
listed=$(sed -n 's/^[0-9a-f]\{64\}  \(db\.dump\|media\.tar\.gz\|manifest\.json\)$/\1/p' "$backup/SHA256SUMS" | sort)
[[ $(wc -l <"$backup/SHA256SUMS") == $(wc -l <<<"$listed") ]] || refuse 'SHA256SUMS contient des lignes invalides.'
[[ $listed == $(printf '%s\n' "${expected[@]}" | grep -vx SHA256SUMS | sort) ]] \
  || refuse 'SHA256SUMS ne couvre pas exactement les fichiers de la sauvegarde.'
log 'Vérification des empreintes SHA-256…'
(cd -- "$backup" && sha256sum -c --strict --quiet SHA256SUMS) || refuse 'Empreinte SHA-256 incorrecte : sauvegarde altérée.'

manifest_value() {
  sed -n "s/^ *\"$1\": \"\{0,1\}\([^\",]*\)\"\{0,1\},\{0,1\}\$/\1/p" "$backup/manifest.json" | head -n 1
}
manifest_migration=''
if [[ -f $backup/manifest.json ]]; then
  [[ $(manifest_value format) == projetassos-backup ]] || refuse 'Manifeste invalide.'
  [[ $(manifest_value formatVersion) == 1 ]] || refuse 'Version du format de sauvegarde non prise en charge.'
  [[ $(manifest_value kind) =~ ^(daily|manual)$ ]] || refuse 'Type de sauvegarde inconnu dans le manifeste.'
  manifest_migration=$(manifest_value lastMigration)
  log "Manifeste : sauvegarde $(manifest_value kind) du $(manifest_value createdAt), commit $(manifest_value commit)."
else
  log 'Ancienne sauvegarde sans manifeste : compatibilité contrôlée à partir du dump.'
fi

# Lecture intégrale de l'archive : gzip, types d'entrées et noms. Seuls des fichiers et répertoires
# ordinaires, relatifs, sans composant « .. » ni nom caché, sont acceptés.
log "Vérification de l'archive des fichiers…"
listing=$(tar -tvzf "$backup/media.tar.gz") || refuse 'Archive des fichiers illisible ou endommagée.'
if grep -qv '^[-d]' <<<"$listing"; then
  refuse "L'archive contient un lien, un périphérique, une FIFO ou une entrée spéciale."
fi
names=$(tar -tzf "$backup/media.tar.gz") || refuse 'Archive des fichiers illisible ou endommagée.'
segment='[A-Za-z0-9][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+)*'
unsafe=$(grep -Evxc "\./|\./$segment(/$segment)*/?" <<<"$names" || true)
[[ $unsafe == 0 ]] || refuse "L'archive contient $unsafe chemin(s) dangereux ou inattendu(s)."
log "Archive valide : $(wc -l <<<"$names") entrées."

# --- 2. Destination : identité, newsletter désactivée, images, base et stockage vides. -------------------
compose_setup

# Newsletter : restauration refusée tant que l'envoi réel n'est pas désactivé (deploy/README.md, « Restaurer
# sans renvoyer d'anciennes newsletters »). Sinon l'API, redémarrée sur l'état de la sauvegarde, pourrait
# regrouper dans un nouveau récapitulatif des annonces déjà envoyées depuis, ou réinscrire au segment Resend
# un abonné désabonné après la sauvegarde. Seules une valeur vide ou « false » sont acceptées : l'API n'active
# l'envoi que pour « true », mais toute autre valeur est ambiguë. La valeur n'est jamais affichée.
newsletter_disabled() { [[ -z ${1,,} || ${1,,} == false ]]; }
newsletter_refusal='NEWSLETTER_ENABLED doit valoir false (ou être vide) pendant la restauration. La réactiver seulement après la réconciliation avec Resend (deploy/README.md).'
# Première lecture, sans Docker : une variable exportée dans le shell prime sur le fichier, comme pour Compose.
if [[ -v NEWSLETTER_ENABLED ]]; then
  newsletter_flag=$NEWSLETTER_ENABLED
else
  newsletter_flag=$(sed -n -E 's/^[[:space:]]*(export[[:space:]]+)?NEWSLETTER_ENABLED[[:space:]]*=[[:space:]]*//p' "$env_file" \
    | tail -n 1 | sed -E "s/[[:space:]]+#.*\$//; s/[[:space:]]+\$//; s/^'(.*)'\$/\\1/; s/^\"(.*)\"\$/\\1/")
fi
newsletter_disabled "$newsletter_flag" || refuse "$newsletter_refusal"

maintenance_lock
log "Destination : projet Compose « $project », contexte Docker « $(docker context show 2>/dev/null || echo inconnu) »."
for volume in postgres_data media_storage; do
  volume_name="${project}_$volume"
  if owner=$(docker volume inspect --format '{{index .Labels "com.docker.compose.project"}}' "$volume_name" 2>/dev/null); then
    [[ $owner == "$project" ]] || refuse "Le volume $volume_name n'appartient pas au projet $project."
    log "Volume existant : $volume_name (créé le $(docker volume inspect --format '{{.CreatedAt}}' "$volume_name"))."
  else
    log "Volume à créer : $volume_name."
  fi
done
for service in back front migrate; do
  [[ -z $(running_containers --filter "label=com.docker.compose.service=$service") ]] \
    || refuse "Le service $service de la destination est démarré : l'arrêter avant la restauration."
done
[[ -z $(running_containers --filter "volume=${project}_media_storage") ]] \
  || refuse 'Un conteneur de la destination utilise le volume des médias.'
while IFS= read -r image; do
  docker image inspect "$image" >/dev/null 2>&1 || refuse "Image absente : $image. Construire les images avant la restauration."
done < <(dc --profile operations config --images)

step='démarrage de PostgreSQL'
writing=0
finish() {
  local status=$?
  trap - EXIT
  if (( status == 0 )); then exit 0; fi
  if (( writing )); then
    dc stop front back >/dev/null 2>&1 || true
    error "Échec à l'étape « $step » (code $status)."
    error "DESTINATION PARTIELLEMENT RESTAURÉE ET INUTILISABLE : back et front sont laissés arrêtés."
    error "Après vérification, supprimer cette destination de récupération (conteneurs et volumes du projet $project), puis relancer la restauration."
    exit 4
  fi
  (( status == 2 || status == 3 )) || error "Échec à l'étape « $step » (code $status). Destination non modifiée."
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

started=$SECONDS
dc up -d --wait --wait-timeout 120 db
db_name=$(database_name)

step='contrôle de la destination'
# Stockage contrôlé en premier : il porte le marqueur d'une restauration interrompue.
storage_state=$(dc run --rm --no-deps -T --entrypoint sh back -c \
  "if [ -e /app/storage/$incomplete_marker ]; then echo interrompue; elif [ -n \"\$(ls -A /app/storage)\" ]; then echo non-vide; else echo vide; fi")
case $storage_state in
  vide) ;;
  interrompue) refuse 'Une restauration précédente a été interrompue sur cette destination : la recréer entièrement.' ;;
  *) refuse "Le stockage des fichiers de la destination n'est pas vide : restauration refusée." ;;
esac
# Seconde lecture, définitive : la valeur réellement reçue par le conteneur de l'API (fichiers Compose
# superposés compris). Le redémarrage final utilise cette même configuration : newsletter désactivée.
# shellcheck disable=SC2016 # expansion évaluée dans le conteneur
newsletter_flag=$(dc run --rm --no-deps -T --entrypoint sh back -c 'printf %s "${NEWSLETTER_ENABLED-}"')
newsletter_disabled "$newsletter_flag" || refuse "$newsletter_refusal"
if [[ $(psql_admin "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg_toast%'") != 0 ]]; then
  refuse "La base $db_name de la destination n'est pas vide : restauration refusée."
fi
[[ $(psql_admin "SELECT count(*) FROM pg_roles WHERE rolname IN ('projetassos_migrator', 'projetassos_app')") == 2 ]] \
  || refuse 'Comptes PostgreSQL de ProjetAssos absents : cluster non initialisé par deploy/postgres-init.sh.'

step='vérification du dump PostgreSQL'
# Lecture intégrale de tous les blocs du dump, sans écriture.
dc exec -T db pg_restore --file=/dev/null <"$backup/db.dump" || refuse 'Dump PostgreSQL endommagé.'
dump_major=$(dc exec -T db pg_restore --list <"$backup/db.dump" | sed -n 's/^; *Dumped from database version: \([0-9]\{1,\}\).*$/\1/p')
target_major=$(( $(psql_admin 'SHOW server_version_num') / 10000 ))
[[ $dump_major =~ ^[0-9]+$ ]] || refuse 'Version PostgreSQL du dump illisible.'
(( dump_major <= target_major )) || refuse "Dump PostgreSQL $dump_major plus récent que la destination ($target_major)."

# Compatibilité applicative : chaque migration appliquée dans la sauvegarde doit exister dans ce dépôt
# (le code peut être plus récent : le service migrate appliquera les migrations manquantes).
step='compatibilité des migrations'
migrations=$(dc exec -T db pg_restore --data-only --table=_prisma_migrations --file=- <"$backup/db.dump" | awk -F'\t' '
  /^COPY public\._prisma_migrations / {
    header = $0; sub(/^[^(]*\(/, "", header); sub(/\).*$/, "", header)
    count = split(header, columns, ", ")
    for (i = 1; i <= count; i++) { if (columns[i] == "migration_name") m = i; if (columns[i] == "finished_at") f = i; if (columns[i] == "rolled_back_at") r = i }
    inside = 1; next
  }
  inside && $0 == "\\." { inside = 0; next }
  inside && $f != "\\N" && $r == "\\N" { print $m }' | sort)
[[ -n $migrations ]] || refuse 'Le dump ne contient aucune migration Prisma appliquée.'
while IFS= read -r migration; do
  [[ $migration =~ ^[0-9A-Za-z_]+$ && -d $root/back/prisma/migrations/$migration ]] \
    || refuse "Version incompatible : migration $migration inconnue de ce dépôt (code plus ancien que la sauvegarde)."
done <<<"$migrations"
if [[ -n $manifest_migration && $manifest_migration != "$(tail -n 1 <<<"$migrations")" ]]; then
  refuse 'Le manifeste ne correspond pas au dump (dernière migration différente).'
fi
log "Sauvegarde compatible : $(wc -l <<<"$migrations") migrations, la dernière connue de ce dépôt."

# --- 3. Écriture. Toute erreur à partir d'ici rend la destination inutilisable (code 4). ---------------
writing=1
step='marquage de la restauration en cours'
dc run --rm --no-deps -T --entrypoint sh back -ceu \
  "test -z \"\$(ls -A /app/storage)\"; : > /app/storage/$incomplete_marker"

step='restauration PostgreSQL'
log 'Restauration de la base (transaction unique, arrêt à la première erreur)…'
dc exec -T db pg_restore -U postgres -d "$db_name" --role=projetassos_migrator \
  --no-owner --no-privileges --single-transaction --exit-on-error <"$backup/db.dump"

step='restauration des fichiers'
log 'Extraction des fichiers…'
dc run --rm --no-deps -T --entrypoint sh back -ceu \
  "test \"\$(ls -A /app/storage)\" = $incomplete_marker; umask 077
   exec tar -xzf - --keep-old-files --no-same-owner --no-same-permissions -C /app/storage" <"$backup/media.tar.gz"
# shellcheck disable=SC2016 # expansions évaluées dans le conteneur
dc run --rm --no-deps -T --entrypoint sh back -ceu \
  'test -z "$(find /app/storage ! -type f ! -type d)"; test -z "$(find /app/storage ! -user node)"'

step='migrations et privilèges'
# prisma migrate deploy puis prisma/app-privileges.sql (droits limités du compte de l'API).
dc --profile operations run --rm --no-deps migrate

step='neutralisation des sessions et liens'
log 'Neutralisation (deploy/restore-neutralize.sql) :'
dc exec -T db psql -X -v ON_ERROR_STOP=1 -U postgres -d "$db_name" <"$root/deploy/restore-neutralize.sql"

step='concordance des médias'
reconcile_status=0
report=$(dc run --rm --no-deps -T back node dist/src/media-reconcile.js) || reconcile_status=$?
printf '%s\n' "$report"
missing=$(sed -n 's/^Références sans fichier : \([0-9]\{1,\}\)$/\1/p' <<<"$report")
if (( reconcile_status != 0 && reconcile_status != 2 )) || [[ $missing != 0 ]]; then
  error "Concordance en échec : des références PostgreSQL n'ont pas de fichier (ou contrôle impossible)."
  exit 1
fi
(( reconcile_status == 0 )) || log 'Avertissement : fichiers orphelins ou ignorés présents dans la sauvegarde (aucun fichier manquant).'

step='retrait du marqueur'
dc run --rm --no-deps -T --entrypoint rm back -- "/app/storage/$incomplete_marker"

step='démarrage des services'
dc up -d --wait --wait-timeout "${RESTORE_START_TIMEOUT:-240}" pdf-worker document-worker back front
step="contrôle de santé de l'API"
dc exec -T back node -e "fetch('http://127.0.0.1:3000/api/v1/health', {signal: AbortSignal.timeout(5000)})
  .then(r => { if (!r.ok) process.exitCode = 1 }).catch(() => { process.exitCode = 1 })"

writing=0
log "Restauration terminée en $(( SECONDS - started )) s : services démarrés et sains."
log "À faire avant d'ouvrir le trafic : réconciliation des suppressions (deploy/README.md) et contrôles fonctionnels."
log "Newsletter désactivée : la réactiver seulement après la réconciliation des abonnés et des campagnes avec Resend (deploy/README.md)."
