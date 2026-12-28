#!/usr/bin/env bash
# Publishes the football games under their unlisted prefix.
# Usage: scripts/publish-games.sh <bucket> <prefix> [aws options...]
set -euo pipefail

S3_BUCKET="$1"
GAMES_PREFIX="$2"
shift 2
aws_options=("$@")

aws_cmd() {
  aws "$@" ${aws_options[@]+"${aws_options[@]}"}
}

# Notes and development pages stay out of the bucket.
private=(--exclude "*.md" --exclude "dev/*" --exclude "*/dev/*")

publish_files() {
  local src="$1" dest="$2" cache_control="$3"
  shift 3
  aws_cmd s3 cp "${src}" "${dest}" --recursive --cache-control "${cache_control}" "$@"
  aws_cmd s3 sync "${src}" "${dest}" --delete --size-only --cache-control "${cache_control}" "$@"
}

# sync --delete does not remove excluded keys, so drop public copies.
for game in qb hc playbook; do
  aws_cmd s3 rm "s3://${S3_BUCKET}/${game}" >/dev/null 2>&1 || true
  aws_cmd s3 rm "s3://${S3_BUCKET}/${game}/" --recursive >/dev/null 2>&1 || true
  [[ -d "${game}" ]] || continue
  dest="s3://${S3_BUCKET}/${GAMES_PREFIX}/${game}/"

  # cp uploads every file, so each one gets its Cache-Control even when its
  # contents are unchanged; the sync after it removes files that are gone.
  # Modules, styles, data, audio sprites and models carry no version in
  # their names and must match one another, so browsers revalidate them.
  publish_files "${game}" "${dest}" "no-cache" \
    --exclude "*.html" --exclude "*.woff2" "${private[@]}"
  publish_files "${game}" "${dest}" "no-cache, no-store, must-revalidate" \
    --exclude "*" --include "*.html" "${private[@]}"
  publish_files "${game}" "${dest}" "public, max-age=604800" \
    --exclude "*" --include "*.woff2" "${private[@]}"

  aws_cmd s3 rm "${dest}" --recursive \
    --exclude "*" --include "*.md" --include "dev/*" --include "*/dev/*"
done

publish_game_alias() {
  local body="$1"
  shift
  [[ -f "${body}" ]] || return 0
  local key
  for key in "$@"; do
    aws_cmd s3api put-object \
      --bucket "${S3_BUCKET}" \
      --key "${key}" \
      --body "${body}" \
      --cache-control "no-cache, no-store, must-revalidate" \
      --content-type "text/html; charset=utf-8" >/dev/null
  done
}

publish_game_alias "qb/index.html" \
  "${GAMES_PREFIX}/qb" "${GAMES_PREFIX}/qb/"
publish_game_alias "qb/fp/index.html" \
  "${GAMES_PREFIX}/qb/fp" "${GAMES_PREFIX}/qb/fp/"
publish_game_alias "hc/index.html" \
  "${GAMES_PREFIX}/hc" "${GAMES_PREFIX}/hc/"
publish_game_alias "playbook/index.html" \
  "${GAMES_PREFIX}/playbook" "${GAMES_PREFIX}/playbook/"
