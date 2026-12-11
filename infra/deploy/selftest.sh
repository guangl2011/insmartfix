#!/usr/bin/env bash
# Offline self-test of the deploy scripts (no docker, no network beyond loopback, no secrets).
# Exercises argument/env validation, the rollback tag guard, and the webhook provider against a
# local HTTP listener. It does NOT touch a real host. Run: infra/deploy/selftest.sh
set -uo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
fails=0
check() { # description, expected-substring, command...
  local desc=$1 want=$2 out
  shift 2
  out=$("$@" 2>&1) && rc=0 || rc=$?
  if [ "$rc" -ne 0 ] && grep -q -- "$want" <<<"$out"; then
    echo "ok   $desc"
  else
    echo "FAIL $desc (rc=$rc): $out"
    fails=$((fails + 1))
  fi
}

SHA=0123456789abcdef0123456789abcdef01234567
clean() { env -i PATH="$PATH" HOME="$HOME" "$@"; }

check "deploy.sh requires its environment" "missing required environment" \
  clean "$HERE/deploy.sh" "$SHA"
check "deploy.sh rejects an unknown provider" "unknown DEPLOY_PROVIDER" \
  clean IMAGE_REPO=ghcr.io/o/r DEPLOY_TOKEN=x DEPLOY_PROVIDER=nope "$HERE/deploy.sh" "$SHA"
check "migrate.sh requires the migrations URL" "MIGRATIONS_DATABASE_URL" \
  clean IMAGE_REPO=ghcr.io/o/r "$HERE/migrate.sh" "$SHA"
check "rollback.sh refuses a non-SHA tag" "not a full commit SHA" \
  clean IMAGE_REPO=ghcr.io/o/r "$HERE/rollback.sh" latest
check "smoke.sh requires the URLs" "API_URL" clean "$HERE/smoke.sh"
check "record.sh requires GitHub credentials" "GH_TOKEN" clean "$HERE/record.sh" previous staging

# webhook provider: the request carries the image ref and the bearer token, and the token is not
# printed by the script.
LOG=$(mktemp)
trap 'rm -f "$LOG"; [ -n "${SRV:-}" ] && kill "$SRV" 2>/dev/null' EXIT
python3 -I - "$LOG" <<'PY' &
import http.server, sys
log = sys.argv[1]
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("content-length", 0))).decode()
        with open(log, "a") as f:
            f.write(f"{self.path} auth={self.headers.get('authorization')} body={body}\n")
        self.send_response(200); self.end_headers()
    def log_message(self, *a): pass
srv = http.server.HTTPServer(("127.0.0.1", 0), H)
open(log + ".port", "w").write(str(srv.server_port))
srv.serve_forever()
PY
SRV=$!
for _ in $(seq 50); do [ -s "$LOG.port" ] && break; sleep 0.1; done
PORT=$(cat "$LOG.port")
OUT=$(clean IMAGE_REPO=GHCR.io/Owner/Repo DEPLOY_TOKEN=selftest-token DEPLOY_PROVIDER=webhook \
  DEPLOY_HOOK_API_URL="http://127.0.0.1:$PORT/api" DEPLOY_HOOK_WEB_URL="http://127.0.0.1:$PORT/web" \
  "$HERE/deploy.sh" "$SHA" 2>&1) && rc=0 || rc=$?
if [ "$rc" -eq 0 ] && grep -q "/api auth=Bearer selftest-token body={\"image\": \"ghcr.io/owner/repo/api:$SHA\"}" "$LOG" \
  && grep -q "/web auth=Bearer selftest-token body={\"image\": \"ghcr.io/owner/repo/web:$SHA\"}" "$LOG" \
  && ! grep -q selftest-token <<<"$OUT"; then
  echo "ok   webhook provider posts both images with the token and does not echo it"
else
  echo "FAIL webhook provider (rc=$rc): $OUT"; cat "$LOG"
  fails=$((fails + 1))
fi
rm -f "$LOG.port"
if [ "$fails" -eq 0 ]; then
  echo "selftest passed"
else
  echo "$fails failure(s)"
  exit 1
fi
