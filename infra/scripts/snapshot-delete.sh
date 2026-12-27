#!/usr/bin/env bash
# Delete one update snapshot and the image tags that keep its images: snapshot-delete.sh <id>
set -euo pipefail

STACK_ROOT="${STACK_ROOT:-/opt/stack}"
SNAP_ID="${1:-}"
[[ "${SNAP_ID}" =~ ^[0-9]{8}-[0-9]{6}$ ]] || { echo '{"ok":false,"error":"Invalid snapshot id"}' >&2; exit 1; }

rm -rf "${STACK_ROOT:?}/data/update-backups/${SNAP_ID}"
docker images --format '{{.Repository}}:{{.Tag}}' 2>/dev/null \
  | { grep -E "^dpanel-rollback/[^:]+:${SNAP_ID}\$" || true; } \
  | xargs -r docker rmi >/dev/null 2>&1 || true
echo '{"ok":true}'
