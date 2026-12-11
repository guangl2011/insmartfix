#!/usr/bin/env bash
# Pre-deploy migration job (LAUNCH_PLAN §3): run `alembic upgrade head` with the NEW api image
# against the target database, before any traffic moves. Migrations are expand/contract, so the
# previous image keeps working against the migrated schema and rollback never needs a DB rollback.
#
#   IMAGE_REPO=ghcr.io/owner/repo MIGRATIONS_DATABASE_URL=... infra/deploy/migrate.sh <image-tag>
#
# The database must be reachable from where this runs (GitHub runner or the host's job runner).
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=infra/deploy/lib.sh
. "$HERE/lib.sh"

TAG=${1:?usage: migrate.sh <image-tag>}
require_env IMAGE_REPO MIGRATIONS_DATABASE_URL
IMAGE=$(image_ref api "$TAG")

echo "migrate: alembic upgrade head with $IMAGE"
# Values are passed by name (-e NAME) so they never appear on a command line or in logs.
# DATABASE_URL falls back to the migrations URL because alembic/env.py reads either.
export DATABASE_URL="${DATABASE_URL:-$MIGRATIONS_DATABASE_URL}"
docker run --rm -e MIGRATIONS_DATABASE_URL -e DATABASE_URL "$IMAGE" alembic upgrade head
echo "migrate: done"
