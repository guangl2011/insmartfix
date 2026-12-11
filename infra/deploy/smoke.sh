#!/usr/bin/env bash
# Post-deploy smoke (LAUNCH_PLAN §3, TEST_PLAN §8.7): the API and web answer, and the web edge
# sends HSTS and CSP. Polls for up to SMOKE_TIMEOUT seconds so a rolling deploy can settle.
#
#   API_URL=https://api.staging.example WEB_URL=https://staging.example infra/deploy/smoke.sh
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=infra/deploy/lib.sh
. "$HERE/lib.sh"
require_env API_URL WEB_URL

TIMEOUT=${SMOKE_TIMEOUT:-180}
API_URL=${API_URL%/}
WEB_URL=${WEB_URL%/}

wait_for() { # url, label
  local url=$1 label=$2 deadline=$((SECONDS + TIMEOUT))
  until curl -fsS --max-time 10 -o /dev/null "$url"; do
    [ "$SECONDS" -lt "$deadline" ] || die "smoke: $label did not become healthy within ${TIMEOUT}s ($url)"
    sleep 5
  done
  echo "smoke: $label ok"
}

wait_for "$API_URL/v1/readyz" "api readyz"
wait_for "$WEB_URL/api/healthz" "web healthz"

HEADERS=$(curl -fsS --max-time 10 -D - -o /dev/null "$WEB_URL/login")
for h in strict-transport-security content-security-policy; do
  grep -qi "^$h:" <<<"$HEADERS" || die "smoke: web response lacks $h"
done
echo "smoke: web security headers present"

if [ "${SMOKE_LOGIN:-}" = 1 ] && [ -n "${SEED_PASSWORD:-}" ]; then
  # Optional authenticated check with the seeded contractor (TEST_PLAN §5, needs the seed to have
  # run, so the caller sets SMOKE_LOGIN=1 only then); the body is not logged.
  code=$(printf '{"email":"marco@test.insmart.ai","password":%s}' "$(jq -Rn --arg p "$SEED_PASSWORD" '$p')" |
    curl -sS --max-time 15 -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' \
      --data @- "$API_URL/v1/auth/login")
  [ "$code" = 200 ] || die "smoke: seeded login returned HTTP $code"
  echo "smoke: seeded login ok"
fi
echo "smoke: passed"
