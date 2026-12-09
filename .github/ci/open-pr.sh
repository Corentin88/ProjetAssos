#!/usr/bin/env bash
# Indique si le push d'une branche de travail est déjà couvert par une PR ouverte vers develop ou main.
# Écrit run=false dans $GITHUB_OUTPUT dans ce cas, run=true sinon. Toute erreur (API, jq, réseau) laisse
# run=true : sans certitude, le push effectue tous ses contrôles plutôt que de risquer d'en sauter.
# Usage : open-pr.sh "<message du résumé GitHub si une PR couvre le commit>"
set -uo pipefail

summary_message=${1:-'Une PR ouverte couvre ce commit.'}
execute=true
# Une PR ouverte reçoit synchronize pour ce push, même si l'API affiche encore son ancien SHA.
if pulls=$(gh api --method GET "repos/$GITHUB_REPOSITORY/pulls" \
    -f state=open -f "head=${GITHUB_REPOSITORY_OWNER}:$GITHUB_REF_NAME" -F per_page=100 --paginate --slurp) \
  && jq -e --arg ref "$GITHUB_REF_NAME" --arg repo "$GITHUB_REPOSITORY" \
      'any(.[][]; .head.ref == $ref and .head.repo.full_name == $repo
       and (.base.ref == "develop" or .base.ref == "main"))' <<< "$pulls" >/dev/null; then
  execute=false
  echo "$summary_message" >> "$GITHUB_STEP_SUMMARY"
fi
echo "run=$execute" >> "$GITHUB_OUTPUT"
