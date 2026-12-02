#!/usr/bin/env bash
set -euo pipefail

case "$1" in
  generate)
    shift
    for name in "$@"; do
      value=$(openssl rand -hex 32)
      printf '::add-mask::%s\n' "$value"
      printf '%s=%s\n' "$name" "$value" >> "${GITHUB_ENV:?}"
    done
    ;;
  redact)
    # Le masquage GitHub s'applique aux journaux, les fichiers joints sont filtrés séparément.
    expressions=()
    for name in POSTGRES_PASSWORD APP_DB_PASSWORD MIGRATOR_DB_PASSWORD AUTH_JWT_SECRET; do
      value=${!name-}
      [[ -n "$value" ]] || continue
      [[ "$value" =~ ^[0-9a-f]{64}$ ]] || exit 1
      expressions+=("s/$value/***/g")
    done
    if (( ${#expressions[@]} )); then
      sed -f <(printf '%s\n' "${expressions[@]}")
    else
      cat
    fi
    ;;
  *) exit 2 ;;
esac
