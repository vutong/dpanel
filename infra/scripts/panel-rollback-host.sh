#!/usr/bin/env bash
# Runs on the VPS host (root) — same work as: sudo dpanel update-rollback <snapshot-id>
# The rollback replaces the files in infra/scripts: helpers are loaded before it starts.
set -euo pipefail

STACK_ROOT="${STACK_ROOT:-/opt/stack}"
# shellcheck source=_helpers.sh
source "${STACK_ROOT}/infra/scripts/_helpers.sh"

export SYSTEM_OP=rollback
export INSTALL_LOG="${STACK_ROOT}/logs/panel/dpanel-update.log"
SNAP_ID="${1:-}"
SNAP="${STACK_ROOT}/data/update-backups/${SNAP_ID}"
FINALIZED=0

finish() {
  FINALIZED=1
  system_update_status_write "$1" "$2" || true
  echo "[dpanel] $(date '+%Y-%m-%d %H:%M:%S') $2" >> "${INSTALL_LOG}"
}
on_exit() {
  [[ "${FINALIZED}" -eq 1 ]] || finish error "Rollback interrupted — run over SSH: sudo dpanel update-rollback ${SNAP_ID}"
}
trap on_exit EXIT

if [[ ! "${SNAP_ID}" =~ ^[0-9]{8}-[0-9]{6}$ || ! -f "${SNAP}/.complete" ]]; then
  finish error "Snapshot not found: ${SNAP_ID}"
  exit 1
fi
if pgrep -f 'infra/scripts/update\.sh' >/dev/null 2>&1; then
  finish error "A dpanel update is running on this server — wait for it to finish"
  exit 1
fi

system_update_status_write "running" "Restoring snapshot ${SNAP_ID}…" || true
if DPANEL_ROLLBACK_KEEP_SITES=1 bash "${STACK_ROOT}/infra/scripts/update-rollback.sh" "${SNAP}"; then
  finish ok "Rollback complete — refresh the page to load the restored panel"
else
  finish error "Rollback did not finish — see log, or run over SSH: sudo dpanel update-rollback ${SNAP_ID}"
  exit 1
fi
