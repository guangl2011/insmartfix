#!/usr/bin/env bash
# Generate representative traffic so the log PII scan has something to scan: good and bad logins,
# a bad bearer token, a malformed body, authenticated reads, and the same through the web BFF.
# Needs SEED_PASSWORD (the seeded accounts). Asserts the expected status of each request (exit 1 on any mismatch, so a vacuous run cannot pass)
# and prints status codes only, never bodies or tokens.
#
#   SEED_PASSWORD=... infra/security/exercise.sh http://localhost:8000 http://localhost:3000
set -uo pipefail
API=${1:?api url}
WEB=${2:?web url}
: "${SEED_PASSWORD:?SEED_PASSWORD is required}"
API=${API%/}
WEB=${WEB%/}

code() { curl -sS -o /dev/null -w '%{http_code}' --max-time 20 "$@"; }
json() { jq -cn --arg e "$1" --arg p "$2" '{email: $e, password: $p}'; }
bad=0
expect() { # label, expected status, actual status
  if [ "$2" = "$3" ]; then
    echo "ok   $1: $3"
  else
    echo "FAIL $1: expected $2, got $3"
    bad=$((bad + 1))
  fi
}
JSON_H='Content-Type: application/json'

expect "api login ok" 200 "$(code -H "$JSON_H" --data "$(json marco@test.insmart.ai "$SEED_PASSWORD")" "$API/v1/auth/login")"
expect "api login wrong password" 401 "$(code -H "$JSON_H" --data "$(json marco@test.insmart.ai wrong-password-1)" "$API/v1/auth/login")"
expect "api login unknown user" 401 "$(code -H "$JSON_H" --data "$(json nobody@example.org wrong-password-2)" "$API/v1/auth/login")"
expect "api login malformed" 422 "$(code -H "$JSON_H" --data '{"email": 7}' "$API/v1/auth/login")"
expect "api bad bearer" 401 "$(code -H 'Authorization: Bearer not-a-real-token-value' "$API/v1/me/schedule")"

TOKEN=$(curl -sS --max-time 20 -H "$JSON_H" --data "$(json ana@test.insmart.ai "$SEED_PASSWORD")" "$API/v1/auth/login" | jq -r '.access_token // empty')
if [ -n "$TOKEN" ]; then
  expect "api schedule" 200 "$(code -H "Authorization: Bearer $TOKEN" "$API/v1/me/schedule")"
  expect "api failure codes" 200 "$(code -H "Authorization: Bearer $TOKEN" "$API/v1/failure-codes")"
else
  echo "FAIL no token from a seeded login: is the stack seeded?"
  bad=$((bad + 1))
fi
unset TOKEN

expect "web login page" 200 "$(code "$WEB/login")"
expect "web bff login ok" 200 "$(code -H "$JSON_H" -H "Origin: $WEB" --data "$(json marco@test.insmart.ai "$SEED_PASSWORD")" "$WEB/api/auth/login")"
expect "web bff login wrong password" 401 "$(code -H "$JSON_H" -H "Origin: $WEB" --data "$(json marco@test.insmart.ai wrong-password-3)" "$WEB/api/auth/login")"
expect "web bff without a session" 401 "$(code -H "Origin: $WEB" "$WEB/api/v1/me/schedule")"

[ "$bad" -eq 0 ] || { echo "exercise: $bad unexpected status(es)"; exit 1; }
