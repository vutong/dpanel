#!/usr/bin/env bash
# Triggered from the panel UI (Dashboard → Rollback): panel-rollback.sh <snapshot-id>
# Starts panel-rollback-host.sh on the VPS host in a detached container, because the rollback
# recreates the panel container this script runs in. The host script writes the final status.
set -euo pipefail

STACK_ROOT="${STACK_ROOT:-/opt/stack}"
# shellcheck source=_helpers.sh
source "${STACK_ROOT}/infra/scripts/_helpers.sh"

export SYSTEM_OP=rollback
LOG="${STACK_ROOT}/logs/panel/dpanel-update.log"
SNAP_ID="${1:-}"

die() {
  system_update_status_write "error" "$*" 2>/dev/null || true
  echo "[dpanel] ERROR: $*" | tee -a "${LOG}" >&2
  exit 1
}

# Lock marker made by beginSystemUpdate (stack.ts); progress is tracked by the status file.
trap 'rmdir "${STACK_ROOT}/data/panel/.update-lock" 2>/dev/null || true' EXIT

mkdir -p "${STACK_ROOT}/logs/panel"
[[ "${SNAP_ID}" =~ ^[0-9]{8}-[0-9]{6}$ ]] || die "Invalid snapshot id"
[[ -f "${STACK_ROOT}/data/update-backups/${SNAP_ID}/.complete" ]] || die "Snapshot ${SNAP_ID} not found"
docker info >/dev/null 2>&1 || die "Cannot reach Docker daemon"

echo "[dpanel] $(date '+%Y-%m-%d %H:%M:%S') Rollback to snapshot ${SNAP_ID} (from UI)" | tee -a "${LOG}" >&2
# --pid=host: the host script must see an update started over SSH.
docker run -d --rm --privileged --network host --pid host -v /:/host alpine:3.20 sh -c \
  "exec chroot /host env STACK_ROOT=/opt/stack bash /opt/stack/infra/scripts/panel-rollback-host.sh ${SNAP_ID}" \
  >/dev/null 2>>"${LOG}" || die "Could not start the rollback — see log"
