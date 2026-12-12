#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/common.sh"
if [[ $# -gt 1 || ( $# -eq 1 && "$1" != '--rebuild-restored-apps' ) ]]; then
  printf '%s\n' 'Usage: infra/scripts/deploy.sh [--rebuild-restored-apps]' >&2
  exit 1
fi
require_config
"$INFRA_ROOT/infra/scripts/preflight.sh" --config-only
require_build_space
require_docker
"${COMPOSE[@]}" config --quiet
"${COMPOSE[@]}" up -d --build --wait --wait-timeout 180
"${COMPOSE[@]}" ps
if [[ "${1:-}" == '--rebuild-restored-apps' ]]; then
  "${COMPOSE[@]}" exec -T controller node restore.mjs
fi
printf '%s\n' 'Platform started. Open PUBLIC_ORIGIN from your stack.env.' 'Project databases and uploads remain in Docker volumes across updates.'
