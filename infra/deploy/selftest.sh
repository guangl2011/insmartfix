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

# record.sh: tag history with a fake `gh` that serves fixtures (newest first). History: A, B (bad),
# C (failed smoke), then a manual rollback to A recorded from B, then D. The live tag is D; the
# previous good tag must be A (not B, which a rollback was made from, and not C, which failed).
FAKE=$(mktemp -d)
trap 'rm -rf "$FAKE"; rm -f "$LOG"; [ -n "${SRV:-}" ] && kill "$SRV" 2>/dev/null' EXIT
A=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa B=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
C=cccccccccccccccccccccccccccccccccccccccc D=dddddddddddddddddddddddddddddddddddddddd
cat >"$FAKE/deployments.json" <<JSON
[{"id":5,"sha":"$D","description":"image $D"},
 {"id":4,"sha":"$A","description":"image $A, rollback-from $B"},
 {"id":3,"sha":"$C","description":"image $C"},
 {"id":2,"sha":"$B","description":"image $B"},
 {"id":1,"sha":"$A","description":"image $A"}]
JSON
for id in 1 2 4 5; do echo '[{"state":"success"}]' >"$FAKE/statuses_$id.json"; done
echo '[{"state":"failure"}]' >"$FAKE/statuses_3.json"
mkdir "$FAKE/bin"
cat >"$FAKE/bin/gh" <<'GH'
#!/usr/bin/env bash
# Minimal fake of `gh api <path> --jq <filter>`: serves $FAKE_GH_DIR fixtures, applies the filter.
path=$2 filter=.
shift 2
while [ $# -gt 0 ]; do
  [ "$1" = --jq ] && filter=$2
  shift
done
if [[ $path == */statuses* ]]; then
  id=${path#*/deployments/}
  id=${id%%/*}
  jq -r "$filter" "$FAKE_GH_DIR/statuses_$id.json"
else
  jq -r "$filter" "$FAKE_GH_DIR/deployments.json"
fi
GH
chmod +x "$FAKE/bin/gh"
rec() { env PATH="$FAKE/bin:$PATH" FAKE_GH_DIR="$FAKE" GH_TOKEN=x GITHUB_REPOSITORY=o/r "$HERE/record.sh" "$@"; }
if [ "$(rec previous staging 0)" = "$D" ] && [ "$(rec previous staging 1)" = "$A" ] \
  && ! rec previous staging 2 >/dev/null 2>&1; then
  echo "ok   record.sh: live is the newest success, previous skips failed and rolled-back-from tags"
else
  echo "FAIL record.sh previous: $(rec previous staging 0 2>&1) / $(rec previous staging 1 2>&1)"
  fails=$((fails + 1))
fi
if [ "$fails" -eq 0 ]; then
  echo "selftest passed"
else
  echo "$fails failure(s)"
  exit 1
fi
