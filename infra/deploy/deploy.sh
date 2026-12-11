#!/usr/bin/env bash
# Point the target environment at an already-built image tag (used by deploy and rollback).
#
#   DEPLOY_PROVIDER=fly|webhook IMAGE_REPO=ghcr.io/owner/repo infra/deploy/deploy.sh <image-tag>
#
# Providers (spec D8 is undecided; both are parameterised, neither has been exercised against a
# real host, see infra/deploy/README.md):
#   fly      needs DEPLOY_TOKEN (Fly API token), FLY_API_APP, FLY_WEB_APP; flyctl on PATH.
#            Runtime config is pushed as staged secrets from the environment (never echoed).
#   webhook  needs DEPLOY_TOKEN, DEPLOY_HOOK_API_URL, DEPLOY_HOOK_WEB_URL. POSTs
#            {"image": "<ref>"} with `Authorization: Bearer $DEPLOY_TOKEN` to each hook; works with
#            any host that can redeploy an image by reference (Render/Railway/own control plane).
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=infra/deploy/lib.sh
. "$HERE/lib.sh"

TAG=${1:?usage: deploy.sh <image-tag>}
require_env IMAGE_REPO DEPLOY_TOKEN DEPLOY_PROVIDER
API_IMAGE=$(image_ref api "$TAG")
WEB_IMAGE=$(image_ref web "$TAG")

case "$DEPLOY_PROVIDER" in
  fly)
    require_env FLY_API_APP FLY_WEB_APP DATABASE_URL JWT_SECRET S3_ENDPOINT_URL S3_BUCKET \
      S3_ACCESS_KEY_ID S3_SECRET_ACCESS_KEY APP_ORIGIN
    export FLY_API_TOKEN=$DEPLOY_TOKEN
    # Runtime configuration, env-only. `secrets import` reads stdin, so values stay off argv.
    printf '%s=%s\n' \
      ENV "${DEPLOY_ENV:-staging}" \
      DATABASE_URL "$DATABASE_URL" \
      JWT_SECRET "$JWT_SECRET" \
      S3_ENDPOINT_URL "$S3_ENDPOINT_URL" \
      S3_BUCKET "$S3_BUCKET" \
      S3_ACCESS_KEY_ID "$S3_ACCESS_KEY_ID" \
      S3_SECRET_ACCESS_KEY "$S3_SECRET_ACCESS_KEY" \
      TRUSTED_PROXIES "${TRUSTED_PROXIES:-[]}" |
      flyctl secrets import --app "$FLY_API_APP" --stage
    printf '%s=%s\n' \
      DATA_SOURCE live \
      API_BASE_URL "${API_INTERNAL_URL:-http://$FLY_API_APP.internal:8000}" \
      APP_ORIGIN "$APP_ORIGIN" \
      TRUSTED_PROXY_HOPS "${TRUSTED_PROXY_HOPS:-1}" |
      flyctl secrets import --app "$FLY_WEB_APP" --stage
    flyctl deploy --app "$FLY_API_APP" --image "$API_IMAGE"
    flyctl deploy --app "$FLY_WEB_APP" --image "$WEB_IMAGE"
    ;;
  webhook)
    require_env DEPLOY_HOOK_API_URL DEPLOY_HOOK_WEB_URL
    for pair in "api|$DEPLOY_HOOK_API_URL|$API_IMAGE" "web|$DEPLOY_HOOK_WEB_URL|$WEB_IMAGE"; do
      IFS='|' read -r name url image <<<"$pair"
      echo "deploy: $name -> $image"
      # The URL and token are read from a curl config on stdin so they stay out of argv and logs.
      printf 'url = "%s"\nheader = "Authorization: Bearer %s"\n' "$url" "$DEPLOY_TOKEN" |
        curl -fsS --retry 3 --config - -X POST -H 'Content-Type: application/json' \
          --data "{\"image\": \"$image\"}" >/dev/null
    done
    ;;
  *)
    die "unknown DEPLOY_PROVIDER '$DEPLOY_PROVIDER' (expected fly or webhook)"
    ;;
esac
echo "deploy: requested $TAG on ${DEPLOY_ENV:-staging}"
