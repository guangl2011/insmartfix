#!/usr/bin/env bash
# Brings the compose e2e stack up behind the https base URL, seeded (M6-T8).
#   e2e-stack/stack.sh up      build + start + seed
#   e2e-stack/stack.sh reset   delete the volumes first, so every offer is back
# Needs SEED_PASSWORD in the env (the caller generates it once per job so a reset keeps it).
# APP_ORIGIN is the https front (e2e-stack/tls-proxy.mjs): the BFF's CSRF check must see the
# origin the browser sends, which is not the http one the web container binds.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
: "${SEED_PASSWORD:?set SEED_PASSWORD}"
# Passed through the environment, which compose interpolation prefers over infra/.env, so the
# developer's own .env is never edited.
export APP_ORIGIN="${APP_ORIGIN:-https://localhost:3443}"
COMPOSE=(docker compose -f infra/docker-compose.yml)

[ -f infra/.env ] || cp infra/.env.example infra/.env

case "${1:-up}" in
  up) ;;
  reset)
    # Deletes the compose volumes (Postgres, MinIO): never by accident on a developer machine.
    [ -n "${CI:-}${STACK_RESET_OK:-}" ] || { echo "reset deletes the local stack's data: set STACK_RESET_OK=1" >&2; exit 2; }
    "${COMPOSE[@]}" down -v --remove-orphans ;;
  *) echo "usage: stack.sh up|reset" >&2; exit 2 ;;
esac
"${COMPOSE[@]}" up -d --build --wait --wait-timeout 300
SEED_PASSWORD="$SEED_PASSWORD" make seed
