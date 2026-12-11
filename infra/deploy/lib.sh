#!/usr/bin/env bash
# Shared helpers for infra/deploy/*. Sourced, not executed. Never prints secret values.
# shellcheck shell=bash

# GHCR image reference for a service ("api" | "web") and an image tag (a full commit SHA).
image_ref() {
  local service=$1 tag=$2
  : "${IMAGE_REPO:?IMAGE_REPO is required, e.g. ghcr.io/<owner>/<repo>}"
  printf '%s/%s:%s\n' "${IMAGE_REPO,,}" "$service" "$tag"
}

die() {
  echo "error: $*" >&2
  exit 1
}

# Fail with the NAMES (never values) of every required variable that is empty.
require_env() {
  local missing=() name
  for name in "$@"; do
    [ -n "${!name:-}" ] || missing+=("$name")
  done
  if [ "${#missing[@]}" -gt 0 ]; then
    die "missing required environment: ${missing[*]}"
  fi
}
