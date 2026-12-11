#!/usr/bin/env bash
# Record which image tag is live, using the GitHub Deployments API (task "staging-image"), so a
# rollback can find the previous tag without any host-specific state.
#
#   infra/deploy/record.sh start   <environment> <image-tag> [rolled-back-from-tag]   # prints the id
#   infra/deploy/record.sh finish  <environment> <deployment-id> <success|failure>
#   infra/deploy/record.sh previous <environment> [skip]       # prints the tag N successes back
#
# `previous <env> 0` is the live tag; `previous <env> 1` (the default) is the last good tag before
# it. Counted over distinct tags, newest first; a tag that a rollback was made FROM is never a
# rollback target again, and a repeated tag counts once.
# The image tag is always the full commit SHA, which is also the deployment's ref/sha.
# Needs GH_TOKEN (deployments: write, or read for `previous`) and GITHUB_REPOSITORY.
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=infra/deploy/lib.sh
. "$HERE/lib.sh"
require_env GH_TOKEN GITHUB_REPOSITORY

TASK=image-tag
cmd=${1:?usage: record.sh start|finish|previous ...}
env_name=${2:?environment required}

case "$cmd" in
  start)
    tag=${3:?image tag required}
    from=${4:-}
    desc="image $tag"
    [ -z "$from" ] || desc="image $tag, rollback-from $from"
    jq -n --arg ref "$tag" --arg env "$env_name" --arg task "$TASK" --arg desc "$desc" \
      '{ref: $ref, environment: $env, task: $task, auto_merge: false, required_contexts: [],
        description: $desc}' |
      gh api "repos/$GITHUB_REPOSITORY/deployments" --input - --jq '.id'
    ;;
  finish)
    id=${3:?deployment id required}
    state=${4:?state required}
    gh api "repos/$GITHUB_REPOSITORY/deployments/$id/statuses" -f state="$state" \
      -f description="smoke ${state}" >/dev/null
    ;;
  previous)
    skip=${3:-1}
    # Newest first: "<id> <sha> <rollback-from sha or ->" for every recorded deployment.
    mapfile -t rows < <(gh api "repos/$GITHUB_REPOSITORY/deployments?environment=$env_name&task=$TASK&per_page=50" \
      --jq '.[] | "\(.id) \(.sha) \((.description // "") | capture("rollback-from (?<f>[0-9a-f]{40})").f // "-")"')
    declare -A bad=() seen=()
    good=()
    for row in "${rows[@]}"; do
      read -r id sha from <<<"$row"
      state=$(gh api "repos/$GITHUB_REPOSITORY/deployments/$id/statuses?per_page=1" --jq '.[0].state // ""')
      [ "$state" = success ] || continue
      [ "$from" = - ] || bad[$from]=1
      good+=("$sha")
    done
    n=0
    for sha in "${good[@]}"; do
      [ -z "${bad[$sha]:-}" ] || continue
      [ -z "${seen[$sha]:-}" ] || continue
      seen[$sha]=1
      if [ "$n" -eq "$skip" ]; then
        echo "$sha"
        exit 0
      fi
      n=$((n + 1))
    done
    die "no good deployment $skip back for environment $env_name (nothing to roll back to)"
    ;;
  *)
    die "unknown command $cmd"
    ;;
esac
