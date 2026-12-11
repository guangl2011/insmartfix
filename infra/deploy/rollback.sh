#!/usr/bin/env bash
# Roll the target environment back by redeploying a previous image tag (LAUNCH_PLAN §4).
# No DB rollback: migrations are expand/contract, so the previous image runs on the current schema.
#
#   infra/deploy/rollback.sh [image-tag]
#
# Without a tag, the image deployed before the live one is used (record.sh previous). The tag must
# exist in the registry for BOTH images before anything is touched. Runs the smoke afterwards.
# Env: everything deploy.sh and smoke.sh need, plus GH_TOKEN/GITHUB_REPOSITORY when no tag given.
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=infra/deploy/lib.sh
. "$HERE/lib.sh"

ENVIRONMENT=${DEPLOY_ENV:-staging}
TAG=${1:-}
if [ -z "$TAG" ]; then
  TAG=$("$HERE/record.sh" previous "$ENVIRONMENT" 1)
fi
[[ "$TAG" =~ ^[0-9a-f]{40}$ ]] || die "rollback: '$TAG' is not a full commit SHA image tag"

for svc in api web; do
  ref=$(image_ref "$svc" "$TAG")
  docker manifest inspect "$ref" >/dev/null 2>&1 || die "rollback: $ref not found in the registry"
done

echo "rollback: $ENVIRONMENT -> $TAG"
"$HERE/deploy.sh" "$TAG"
"$HERE/smoke.sh"
echo "rollback: $ENVIRONMENT is on $TAG and the smoke passed"
