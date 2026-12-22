#!/usr/bin/env bash
set -euo pipefail

S3_BUCKET="josh-personal-site-1"
CF_DISTRIBUTION_ID="E3LDS3FK17E3JF"
FANTASY_IMPORT_STACK="rosterlab-fantasy-import-production"
FANTASY_INSIGHTS_STACK="rosterlab-fantasy-insights-production"
AWS_PROFILE="${AWS_PROFILE:-default}"
AWS_REGION="${AWS_REGION:-us-east-1}"
SOURCE_ENDPOINT="${SOURCE_ENDPOINT:-}"
SECONDARY_SOURCE_ENDPOINT="${SECONDARY_SOURCE_ENDPOINT:-}"
RESEARCH_ENDPOINT="${RESEARCH_ENDPOINT:-}"
GAMES_PREFIX="${GAMES_UNLISTED_PREFIX:-p/7k4m9x2v}"
GAMES_PREFIX="${GAMES_PREFIX#/}"
GAMES_PREFIX="${GAMES_PREFIX%/}"
if [[ -z "${GAMES_PREFIX}" ]]; then
  echo "ERROR: GAMES_PREFIX is empty." >&2
  exit 1
fi

if [[ ! -f "index.html" ]]; then
  echo "ERROR: index.html not found. Run from repo root."
  exit 1
fi

FANTASY_CONFIG_FILE="$(mktemp)"
trap 'rm -f "${FANTASY_CONFIG_FILE}"' EXIT
cp "fantasy/config.js" "${FANTASY_CONFIG_FILE}"
if DISCOVERED_SOURCE_ENDPOINT="$(aws cloudformation describe-stacks \
      --stack-name "${FANTASY_INSIGHTS_STACK}" \
      --query "Stacks[0].Outputs[?OutputKey=='SourceEndpoint'].OutputValue | [0]" \
      --output text \
      --profile "${AWS_PROFILE}" \
      --region "${AWS_REGION}" 2>/dev/null)" &&
    [[ "${DISCOVERED_SOURCE_ENDPOINT}" == https://* ]]; then
  if [[ -n "${SOURCE_ENDPOINT}" ]] &&
      [[ "${SOURCE_ENDPOINT}" != "${DISCOVERED_SOURCE_ENDPOINT}" ]]; then
    SECONDARY_SOURCE_ENDPOINT="${SOURCE_ENDPOINT}"
  fi
  SOURCE_ENDPOINT="${DISCOVERED_SOURCE_ENDPOINT}"
  RESEARCH_ENDPOINT="${DISCOVERED_SOURCE_ENDPOINT}"
fi
if IMPORT_ENDPOINT="$(aws cloudformation describe-stacks \
    --stack-name "${FANTASY_IMPORT_STACK}" \
    --query "Stacks[0].Outputs[?OutputKey=='ImportEndpoint'].OutputValue | [0]" \
    --output text \
    --profile "${AWS_PROFILE}" \
    --region "${AWS_REGION}" 2>/dev/null)" &&
    [[ "${IMPORT_ENDPOINT}" == https://* ]]; then
  IMPORT_ENDPOINT="${IMPORT_ENDPOINT}" \
    SOURCE_ENDPOINT="${SOURCE_ENDPOINT}" \
    SECONDARY_SOURCE_ENDPOINT="${SECONDARY_SOURCE_ENDPOINT}" \
    RESEARCH_ENDPOINT="${RESEARCH_ENDPOINT}" \
    node "scripts/write-fantasy-config.js" "${FANTASY_CONFIG_FILE}"
else
  echo "Fantasy backend is not ready; deploying the static app without private import."
  IMPORT_ENDPOINT="" \
    SOURCE_ENDPOINT="${SOURCE_ENDPOINT}" \
    SECONDARY_SOURCE_ENDPOINT="${SECONDARY_SOURCE_ENDPOINT}" \
    RESEARCH_ENDPOINT="${RESEARCH_ENDPOINT}" \
    node "scripts/write-fantasy-config.js" "${FANTASY_CONFIG_FILE}"
fi

aws s3 sync . "s3://${S3_BUCKET}" \
  --delete \
  --exclude ".git/*" \
  --exclude ".github/*" \
  --exclude ".cursor/*" \
  --exclude ".githooks/*" \
  --exclude ".gitignore" \
  --exclude ".aws-sam/*" \
  --exclude ".DS_Store" \
  --exclude "*.md" \
  --exclude "package.json" \
  --exclude "package-lock.json" \
  --exclude "dist/*" \
  --exclude "deploy.sh" \
  --exclude "debug-pdf-fetch.sh" \
  --exclude ".env" \
  --exclude ".env.*" \
  --exclude "*.zip" \
  --exclude "admin-backend/*" \
  --exclude "extensions/*" \
  --exclude "fantasy-backend/*" \
  --exclude "fantasy-insights/*" \
  --exclude "*/node_modules/*" \
  --exclude "fantasy/config.js" \
  --exclude "_deploy/*" \
  --exclude "docs/*" \
  --exclude "scripts/*" \
  --exclude "permissions-policy.json" \
  --exclude "permissions-policy-expanded.json" \
  --exclude "trust-policy.json" \
  --exclude "qb" \
  --exclude "qb/*" \
  --exclude "hc" \
  --exclude "hc/*" \
  --exclude "playbook" \
  --exclude "playbook/*" \
  --exclude "${GAMES_PREFIX}" \
  --exclude "${GAMES_PREFIX}/*" \
  --profile "${AWS_PROFILE}" \
  --region "${AWS_REGION}"

# `aws s3 sync --delete` skips excluded keys for deletion too, so excluding
# these files does not remove copies a prior deploy may have published.
# Delete them explicitly so they can never remain publicly reachable.
for infra_object in \
  "permissions-policy.json" \
  "permissions-policy-expanded.json" \
  "trust-policy.json"; do
  aws s3 rm "s3://${S3_BUCKET}/${infra_object}" \
    --profile "${AWS_PROFILE}" \
    --region "${AWS_REGION}" >/dev/null 2>&1 || true
done
aws s3 rm "s3://${S3_BUCKET}/" --recursive \
  --exclude "*" \
  --include "*.md" \
  --include ".githooks/*" \
  --include ".gitignore" \
  --include "package.json" \
  --include "package-lock.json" \
  --include "dist/*" \
  --profile "${AWS_PROFILE}" \
  --region "${AWS_REGION}"

# sync --delete does not remove excluded keys, so drop public copies.
for game in qb hc playbook; do
  aws s3 rm "s3://${S3_BUCKET}/${game}" \
    --profile "${AWS_PROFILE}" \
    --region "${AWS_REGION}" >/dev/null 2>&1 || true
  aws s3 rm "s3://${S3_BUCKET}/${game}/" --recursive \
    --profile "${AWS_PROFILE}" \
    --region "${AWS_REGION}" >/dev/null 2>&1 || true
  if [[ -d "${game}" ]]; then
    aws s3 sync "${game}" "s3://${S3_BUCKET}/${GAMES_PREFIX}/${game}/" \
      --delete \
      --profile "${AWS_PROFILE}" \
      --region "${AWS_REGION}"
  fi
done

publish_game_alias() {
  local body="$1"
  shift
  [[ -f "${body}" ]] || return 0
  local key
  for key in "$@"; do
    aws s3api put-object \
      --bucket "${S3_BUCKET}" \
      --key "${key}" \
      --body "${body}" \
      --cache-control "no-cache, no-store, must-revalidate" \
      --content-type "text/html; charset=utf-8" \
      --profile "${AWS_PROFILE}" \
      --region "${AWS_REGION}" >/dev/null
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

aws s3 cp "${FANTASY_CONFIG_FILE}" "s3://${S3_BUCKET}/fantasy/config.js" \
  --cache-control "no-cache, no-store, must-revalidate" \
  --content-type "application/javascript; charset=utf-8" \
  --profile "${AWS_PROFILE}" \
  --region "${AWS_REGION}"

aws s3 cp "s3://${S3_BUCKET}/index.html" "s3://${S3_BUCKET}/index.html" \
  --metadata-directive REPLACE \
  --cache-control "no-cache, no-store, must-revalidate" \
  --content-type "text/html; charset=utf-8" \
  --profile "${AWS_PROFILE}" \
  --region "${AWS_REGION}"

aws s3 cp "s3://${S3_BUCKET}/resume/index.html" "s3://${S3_BUCKET}/resume/index.html" \
  --metadata-directive REPLACE \
  --cache-control "no-cache, no-store, must-revalidate" \
  --content-type "text/html; charset=utf-8" \
  --profile "${AWS_PROFILE}" \
  --region "${AWS_REGION}"

aws s3 cp "s3://${S3_BUCKET}/admin/index.html" "s3://${S3_BUCKET}/admin/index.html" \
  --metadata-directive REPLACE \
  --cache-control "no-cache, no-store, must-revalidate" \
  --content-type "text/html; charset=utf-8" \
  --profile "${AWS_PROFILE}" \
  --region "${AWS_REGION}"

aws s3 cp "s3://${S3_BUCKET}/sunset/index.html" "s3://${S3_BUCKET}/sunset/index.html" \
  --metadata-directive REPLACE \
  --cache-control "no-cache, no-store, must-revalidate" \
  --content-type "text/html; charset=utf-8" \
  --profile "${AWS_PROFILE}" \
  --region "${AWS_REGION}"

aws s3 cp "s3://${S3_BUCKET}/fantasy/index.html" "s3://${S3_BUCKET}/fantasy/index.html" \
  --metadata-directive REPLACE \
  --cache-control "no-cache, no-store, must-revalidate" \
  --content-type "text/html; charset=utf-8" \
  --profile "${AWS_PROFILE}" \
  --region "${AWS_REGION}"

aws s3 cp "s3://${S3_BUCKET}/fantasy/football/index.html" "s3://${S3_BUCKET}/fantasy/football/index.html" \
  --metadata-directive REPLACE \
  --cache-control "no-cache, no-store, must-revalidate" \
  --content-type "text/html; charset=utf-8" \
  --profile "${AWS_PROFILE}" \
  --region "${AWS_REGION}"

for key in \
  "fantasy/connector/index.html" \
  "fantasy/connector/privacy.html"; do
  if aws s3api head-object --bucket "${S3_BUCKET}" --key "${key}" \
    --profile "${AWS_PROFILE}" --region "${AWS_REGION}" >/dev/null 2>&1; then
    aws s3 cp "s3://${S3_BUCKET}/${key}" "s3://${S3_BUCKET}/${key}" \
      --metadata-directive REPLACE \
      --cache-control "no-cache, no-store, must-revalidate" \
      --content-type "text/html; charset=utf-8" \
      --profile "${AWS_PROFILE}" \
      --region "${AWS_REGION}"
  fi
done

# CloudFront/S3 has no "index.html for subfolders" behavior, so directory
# URLs need an HTML object at both `path` and `path/`.
for key in "resume" "resume/"; do
  aws s3api put-object \
    --bucket "${S3_BUCKET}" \
    --key "${key}" \
    --body "resume/index.html" \
    --cache-control "no-cache, no-store, must-revalidate" \
    --content-type "text/html; charset=utf-8" \
    --profile "${AWS_PROFILE}" \
    --region "${AWS_REGION}" >/dev/null
done

for key in "admin" "admin/"; do
  aws s3api put-object \
    --bucket "${S3_BUCKET}" \
    --key "${key}" \
    --body "admin/index.html" \
    --cache-control "no-cache, no-store, must-revalidate" \
    --content-type "text/html; charset=utf-8" \
    --profile "${AWS_PROFILE}" \
    --region "${AWS_REGION}" >/dev/null
done

for key in "aisimulator" "aisimulator/"; do
  aws s3api put-object \
    --bucket "${S3_BUCKET}" \
    --key "${key}" \
    --body "aisimulator/index.html" \
    --cache-control "no-cache, no-store, must-revalidate" \
    --content-type "text/html; charset=utf-8" \
    --profile "${AWS_PROFILE}" \
    --region "${AWS_REGION}" >/dev/null
done

for key in "sunset" "sunset/"; do
  aws s3api put-object \
    --bucket "${S3_BUCKET}" \
    --key "${key}" \
    --body "sunset/index.html" \
    --cache-control "no-cache, no-store, must-revalidate" \
    --content-type "text/html; charset=utf-8" \
    --profile "${AWS_PROFILE}" \
    --region "${AWS_REGION}" >/dev/null
done

for key in "fantasy" "fantasy/"; do
  aws s3api put-object \
    --bucket "${S3_BUCKET}" \
    --key "${key}" \
    --body "fantasy/index.html" \
    --cache-control "no-cache, no-store, must-revalidate" \
    --content-type "text/html; charset=utf-8" \
    --profile "${AWS_PROFILE}" \
    --region "${AWS_REGION}" >/dev/null
done

for key in "fantasy/football" "fantasy/football/"; do
  aws s3api put-object \
    --bucket "${S3_BUCKET}" \
    --key "${key}" \
    --body "fantasy/football/index.html" \
    --cache-control "no-cache, no-store, must-revalidate" \
    --content-type "text/html; charset=utf-8" \
    --profile "${AWS_PROFILE}" \
    --region "${AWS_REGION}" >/dev/null
done

# The admin login is a single shared password, so cap request rates on the
# whole stage and more tightly on the login route.
ADMIN_API_ID="nk1byjfld0"
if aws apigatewayv2 get-api --api-id "${ADMIN_API_ID}" \
    --profile "${AWS_PROFILE}" --region "${AWS_REGION}" >/dev/null 2>&1; then
  LOGIN_ROUTE="$(aws apigatewayv2 get-routes --api-id "${ADMIN_API_ID}" \
    --query "Items[?ends_with(RouteKey, ' /admin/login')].RouteKey | [0]" --output text \
    --profile "${AWS_PROFILE}" --region "${AWS_REGION}")"
  for stage in $(aws apigatewayv2 get-stages --api-id "${ADMIN_API_ID}" \
      --query 'Items[].StageName' --output text \
      --profile "${AWS_PROFILE}" --region "${AWS_REGION}"); do
    args=(--api-id "${ADMIN_API_ID}" --stage-name "${stage}"
      --default-route-settings 'ThrottlingBurstLimit=10,ThrottlingRateLimit=5')
    if [[ -n "${LOGIN_ROUTE}" && "${LOGIN_ROUTE}" != "None" ]]; then
      args+=(--route-settings "{\"${LOGIN_ROUTE}\":{\"ThrottlingBurstLimit\":3,\"ThrottlingRateLimit\":1}}")
    fi
    aws apigatewayv2 update-stage "${args[@]}" \
      --profile "${AWS_PROFILE}" --region "${AWS_REGION}" >/dev/null ||
      echo "WARNING: could not throttle ${ADMIN_API_ID} stage ${stage}."
  done
else
  echo "WARNING: admin API ${ADMIN_API_ID} not found; skipping throttling."
fi

aws cloudfront create-invalidation \
  --distribution-id "${CF_DISTRIBUTION_ID}" \
  --paths "/*" \
  --profile "${AWS_PROFILE}" \
  --region "${AWS_REGION}" >/dev/null

echo "Done ✅  https://www.joshuasuzuki.com"
