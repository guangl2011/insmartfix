#!/usr/bin/env bash
# Verify the web edge's security headers (NFR-6 "security headers (CSP, HSTS) on web"; M6-T7).
#
#   infra/security/check_headers.sh https://staging.example [path ...]
#
# Fails (exit 1) on: no HSTS, HSTS max-age under 6 months or without includeSubDomains; no CSP; a
# CSP without default-src 'self', object-src 'none', base-uri 'self' or frame-ancestors 'none'; any
# wildcard or http: source, or 'unsafe-eval'; missing nosniff, X-Frame-Options, Referrer-Policy;
# an X-Powered-By header. 'unsafe-inline' in script-src is only a WARNING (Next.js bootstrap
# scripts; apps/web/next.config.ts says a nonce is future work) unless STRICT_CSP=1.
set -uo pipefail

BASE=${1:?usage: check_headers.sh <base-url> [path ...]}
shift
PATHS=("$@")
[ "${#PATHS[@]}" -gt 0 ] || PATHS=(/ /login)
BASE=${BASE%/}
fails=0
warns=0

fail() { echo "FAIL $*"; fails=$((fails + 1)); }
warn() { echo "WARN $*"; warns=$((warns + 1)); }

for path in "${PATHS[@]}"; do
  echo "== $BASE$path"
  # -L is deliberately absent: a redirect must itself carry the headers.
  if ! HEADERS=$(curl -sS --max-time 20 -D - -o /dev/null "$BASE$path" | tr -d '\r'); then
    fail "$path: request failed"
    continue
  fi
  header() { grep -i "^$1:" <<<"$HEADERS" | head -1 | cut -d: -f2- | sed 's/^ *//'; }

  hsts=$(header strict-transport-security)
  if [ -z "$hsts" ]; then
    fail "$path: no Strict-Transport-Security"
  else
    age=$(grep -oiE 'max-age=[0-9]+' <<<"$hsts" | head -1 | cut -d= -f2)
    [ "${age:-0}" -ge 15768000 ] || fail "$path: HSTS max-age ${age:-none} is under 6 months"
    grep -qi 'includeSubDomains' <<<"$hsts" || fail "$path: HSTS lacks includeSubDomains"
  fi

  csp=$(header content-security-policy)
  if [ -z "$csp" ]; then
    fail "$path: no Content-Security-Policy"
  else
    for want in "default-src 'self'" "object-src 'none'" "base-uri 'self'" "frame-ancestors 'none'"; do
      grep -qF "$want" <<<"$csp" || fail "$path: CSP lacks $want"
    done
    grep -qE "(^|[ ;])[^ ;]*\*[^ ;]*" <<<"$csp" && fail "$path: CSP has a wildcard source"
    grep -qE "(^|[ ;])https?:([ ;]|$)" <<<"$csp" && fail "$path: CSP allows a whole scheme (http:/https:)"
    grep -qF "'unsafe-eval'" <<<"$csp" && fail "$path: CSP allows 'unsafe-eval'"
    script_src=$(grep -oE "script-src[^;]*" <<<"$csp" | head -1)
    if grep -qF "'unsafe-inline'" <<<"$script_src"; then
      if [ "${STRICT_CSP:-0}" = 1 ]; then
        fail "$path: script-src allows 'unsafe-inline'"
      else
        warn "$path: script-src allows 'unsafe-inline' (known; nonce-based CSP not implemented)"
      fi
    fi
  fi

  grep -qi '^x-content-type-options: *nosniff' <<<"$HEADERS" || fail "$path: no X-Content-Type-Options: nosniff"
  grep -qiE '^x-frame-options: *(deny|sameorigin)' <<<"$HEADERS" || fail "$path: no X-Frame-Options"
  [ -n "$(header referrer-policy)" ] || fail "$path: no Referrer-Policy"
  [ -z "$(header x-powered-by)" ] || fail "$path: X-Powered-By leaks the framework"
done

echo "headers: $fails failure(s), $warns warning(s)"
[ "$fails" -eq 0 ]
