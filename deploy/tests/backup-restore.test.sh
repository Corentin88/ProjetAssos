#!/usr/bin/env bash
# Tests légers, sans Docker, des garde-fous de deploy/backup.sh et deploy/restore.sh : tout ce qui est
# contrôlé avant le premier appel à Docker (destination de sauvegarde, contenu et archive d'une sauvegarde
# à restaurer). Un faux client `docker` fait échouer le test s'il est appelé.
#   bash deploy/tests/backup-restore.test.sh
# Prérequis Linux : Bash, GNU tar, coreutils (sha256sum, stat).
set -uo pipefail
deploy=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
mkdir -p "$work/bin"
cat >"$work/bin/docker" <<'EOF'
#!/bin/sh
echo "docker appelé : $*" >>"${DOCKER_CALLS:?}"
exit 99
EOF
chmod +x "$work/bin/docker"
export PATH="$work/bin:$PATH" DOCKER_CALLS="$work/docker-calls"
: >"$DOCKER_CALLS"

passed=0
failed=0
# expect <libellé> <code attendu> <motif attendu dans la sortie> <commande…>
expect() {
  local label=$1 code=$2 pattern=$3 status
  shift 3
  "$@" >"$work/out" 2>&1
  status=$?
  if [[ $status == "$code" ]] && grep -q -- "$pattern" "$work/out"; then
    passed=$((passed + 1))
  else
    failed=$((failed + 1))
    printf 'ÉCHEC : %s (code %s, attendu %s)\n' "$label" "$status" "$code"
    sed 's/^/    /' "$work/out" | tail -n 5
  fi
}

# --- Sauvegarde fictive au format actuel. ------------------------------------------------------------------
mkdir -p "$work/storage/content-images" "$work/storage/trails"
printf 'image fictive' >"$work/storage/content-images/0b6e2f4c-0000-4000-8000-000000000001.png"
printf '<gpx/>' >"$work/storage/trails/0b6e2f4c-0000-4000-8000-000000000002.gpx"
make_backup() { # make_backup <nom> [sans-manifeste] : crée une sauvegarde valide et affiche son chemin
  local dir="$work/backups/$1"
  mkdir -p "$dir"
  head -c 4096 /dev/urandom >"$dir/db.dump"
  tar -czf "$dir/media.tar.gz" -C "$work/storage" .
  if [[ ${2-} != sans-manifeste ]]; then
    printf '{\n  "format": "projetassos-backup",\n  "formatVersion": 1,\n  "kind": "daily",\n  "createdAt": "2026-12-11T02:00:00Z",\n    "commit": null,\n    "lastMigration": "20261210000300_category_navigation_order",\n}\n' >"$dir/manifest.json"
  fi
  resum "$dir"
  printf '%s' "$dir"
}
resum() {
  local files=(db.dump media.tar.gz)
  [[ -f $1/manifest.json ]] && files+=(manifest.json)
  (cd -- "$1" && sha256sum "${files[@]}" >SHA256SUMS)
}
restore() { PROD_ENV_FILE="$work/absent.env" bash "$deploy/restore.sh" "$@"; }
archive_from() { # archive_from <sauvegarde> <répertoire> [options tar…]
  local dir=$1 source=$2
  shift 2
  tar -czf "$dir/media.tar.gz" "$@" -C "$source" .
  resum "$dir"
}

# Une sauvegarde valide franchit tous les contrôles hors Docker, puis s'arrête sur le fichier de variables absent.
valid=$(make_backup projetassos-daily-20261211T020000Z-Valide01)
expect 'sauvegarde valide' 2 'Fichier de variables illisible' restore --project projetassos-test "$valid"
grep -q 'Archive valide' "$work/out" || { failed=$((failed + 1)); echo 'ÉCHEC : archive valide non reconnue'; }
legacy=$(make_backup projetassos-20261122T101010Z-Ancien01 sans-manifeste)
expect 'ancien format sans manifeste' 2 'Fichier de variables illisible' restore --project projetassos-test "$legacy"

expect 'projet absent' 2 'Usage' restore "$valid"
expect 'option inconnue' 2 'Usage' restore --force --project projetassos-test "$valid"
expect 'chemin relatif' 2 'absolu' restore --project projetassos-test backups/projetassos-daily-20261211T020000Z-Valide01
expect 'sauvegarde absente' 2 'introuvable' restore --project projetassos-test "$work/backups/projetassos-daily-20261211T020000Z-Absent01"
ln -s "$valid" "$work/backups/projetassos-daily-20261211T020000Z-Lien0001"
expect 'lien symbolique vers une sauvegarde' 2 'introuvable' restore --project projetassos-test "$work/backups/projetassos-daily-20261211T020000Z-Lien0001"
other=$(make_backup sauvegarde-quelconque)
expect 'nom de dossier inattendu' 2 'Nom de dossier' restore --project projetassos-test "$other"

broken=$(make_backup projetassos-daily-20261211T020000Z-Incomp01); rm "$broken/media.tar.gz"
expect 'fichier manquant' 2 'Sauvegarde incomplète' restore --project projetassos-test "$broken"
broken=$(make_backup projetassos-daily-20261211T020000Z-Extra001); echo x >"$broken/notes.txt"
expect 'fichier inattendu' 2 'Fichier inattendu' restore --project projetassos-test "$broken"
broken=$(make_backup projetassos-daily-20261211T020000Z-Sha00001); printf 'X' >>"$broken/db.dump"
expect 'empreinte incorrecte' 2 'Empreinte SHA-256 incorrecte' restore --project projetassos-test "$broken"
broken=$(make_backup projetassos-daily-20261211T020000Z-Sums0001); sed -i '/manifest.json/d' "$broken/SHA256SUMS"
expect 'SHA256SUMS incomplet' 2 'ne couvre pas exactement' restore --project projetassos-test "$broken"
broken=$(make_backup projetassos-daily-20261211T020000Z-Fmt00001); sed -i 's/"formatVersion": 1/"formatVersion": 2/' "$broken/manifest.json"; resum "$broken"
expect 'format non pris en charge' 2 'non prise en charge' restore --project projetassos-test "$broken"
broken=$(make_backup projetassos-daily-20261211T020000Z-Tgz00001); head -c 100 "$valid/media.tar.gz" >"$broken/media.tar.gz"; resum "$broken"
expect 'archive endommagée' 2 'illisible ou endommagée' restore --project projetassos-test "$broken"

# Archives forgées : lien symbolique, lien physique, remontée « .. », chemin absolu, nom caché.
mkdir -p "$work/forge/content-images"
printf a >"$work/forge/content-images/a.png"
ln -s /etc/passwd "$work/forge/content-images/b.png"
broken=$(make_backup projetassos-daily-20261211T020000Z-Symlk001); archive_from "$broken" "$work/forge"
expect "lien symbolique dans l'archive" 2 'un lien' restore --project projetassos-test "$broken"
rm "$work/forge/content-images/b.png"; ln "$work/forge/content-images/a.png" "$work/forge/content-images/b.png"
broken=$(make_backup projetassos-daily-20261211T020000Z-Hard0001); archive_from "$broken" "$work/forge"
expect "lien physique dans l'archive" 2 'un lien' restore --project projetassos-test "$broken"
rm "$work/forge/content-images/b.png"
broken=$(make_backup projetassos-daily-20261211T020000Z-Dotdot01)
archive_from "$broken" "$work/forge" --transform 's,^\./content-images/a\.png$,./content-images/../../evil.png,'
expect "remontée « .. » dans l'archive" 2 'dangereux' restore --project projetassos-test "$broken"
broken=$(make_backup projetassos-daily-20261211T020000Z-Abs00001)
archive_from "$broken" "$work/forge" -P --transform 's,^\./content-images/a\.png$,/tmp/evil.png,'
expect "chemin absolu dans l'archive" 2 'dangereux' restore --project projetassos-test "$broken"
broken=$(make_backup projetassos-daily-20261211T020000Z-Cache001)
archive_from "$broken" "$work/forge" --transform 's,^\./content-images/a\.png$,./content-images/.cache,'
expect "nom caché dans l'archive" 2 'dangereux' restore --project projetassos-test "$broken"

# --- Newsletter : restauration refusée si l'envoi réel n'est pas désactivé (contrôle avant Docker). ---------
# Un fichier accepté passe au verrou de maintenance, ici volontairement inutilisable : aucun appel à Docker.
env_restore() { # env_restore <contenu du fichier de variables> [VAR=valeur…]
  printf '%s\n' "$1" >"$work/newsletter.env"
  shift
  env -u NEWSLETTER_ENABLED PROD_ENV_FILE="$work/newsletter.env" PROJETASSOS_LOCK_DIR="$work/verrou-absent" "$@" \
    bash "$deploy/restore.sh" --project projetassos-test "$valid"
}
expect 'newsletter activée' 2 'NEWSLETTER_ENABLED doit valoir false' env_restore 'NEWSLETTER_ENABLED=true'
expect 'newsletter activée (majuscules, guillemets, commentaire)' 2 'NEWSLETTER_ENABLED doit valoir false' \
  env_restore 'NEWSLETTER_ENABLED="TRUE" # envoi réel'
expect 'newsletter activée par export' 2 'NEWSLETTER_ENABLED doit valoir false' env_restore 'export NEWSLETTER_ENABLED=true'
expect 'dernière définition retenue' 2 'NEWSLETTER_ENABLED doit valoir false' \
  env_restore $'NEWSLETTER_ENABLED=false\nNEWSLETTER_ENABLED=true'
expect 'valeur ambiguë refusée' 2 'NEWSLETTER_ENABLED doit valoir false' env_restore 'NEWSLETTER_ENABLED=1'
expect 'variable du shell prioritaire sur le fichier' 2 'NEWSLETTER_ENABLED doit valoir false' \
  env_restore 'NEWSLETTER_ENABLED=false' NEWSLETTER_ENABLED=true
expect 'newsletter désactivée acceptée' 2 'Répertoire de verrou inutilisable' env_restore "NEWSLETTER_ENABLED='false'"
expect 'newsletter absente acceptée' 2 'Répertoire de verrou inutilisable' env_restore 'SMTP_URL='
expect 'newsletter vide acceptée' 2 'Répertoire de verrou inutilisable' env_restore 'NEWSLETTER_ENABLED='
expect 'variable du shell désactivée acceptée' 2 'Répertoire de verrou inutilisable' \
  env_restore 'NEWSLETTER_ENABLED=true' NEWSLETTER_ENABLED=false

# --- Destination de sauvegarde. -----------------------------------------------------------------------------
mkdir -m 700 "$work/prive"
mkdir -m 755 "$work/ouvert"
ln -s "$work/prive" "$work/lien"
expect 'option de sauvegarde inconnue' 2 'Usage' env BACKUP_DIR="$work/prive" bash "$deploy/backup.sh" --weekly
expect 'BACKUP_DIR absent' 2 'Définissez BACKUP_DIR' env -u BACKUP_DIR bash "$deploy/backup.sh"
expect 'BACKUP_DIR relatif' 2 'absolu' env BACKUP_DIR=relatif bash "$deploy/backup.sh"
expect 'BACKUP_DIR inexistant' 2 'répertoire existant' env BACKUP_DIR="$work/absent" bash "$deploy/backup.sh"
expect 'BACKUP_DIR lien symbolique' 2 'répertoire existant' env BACKUP_DIR="$work/lien" bash "$deploy/backup.sh"
expect 'BACKUP_DIR non privé' 2 '0700' env BACKUP_DIR="$work/ouvert" bash "$deploy/backup.sh"
expect 'BACKUP_DIR dans le dépôt' 2 'hors du dépôt' env BACKUP_DIR="$deploy" bash "$deploy/backup.sh"
expect 'BACKUP_DIR accepté' 2 'Fichier de variables illisible' env BACKUP_DIR="$work/prive" PROD_ENV_FILE="$work/absent.env" bash "$deploy/backup.sh" --daily

if [[ -s $DOCKER_CALLS ]]; then
  failed=$((failed + 1))
  echo 'ÉCHEC : Docker a été appelé avant la fin des contrôles :'
  cat "$DOCKER_CALLS"
fi
printf 'Garde-fous de sauvegarde et de restauration : %d réussis, %d échecs.\n' "$passed" "$failed"
(( failed == 0 ))
