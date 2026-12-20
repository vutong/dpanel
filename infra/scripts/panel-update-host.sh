#!/usr/bin/env bash
# Runs on the VPS host (root) — same work as: sudo dpanel update
set -euo pipefail

STACK_ROOT="${STACK_ROOT:-/opt/stack}"
# shellcheck source=_helpers.sh
source "${STACK_ROOT}/infra/scripts/_helpers.sh"

LOG="${STACK_ROOT}/logs/panel/dpanel-update.log"
export INSTALL_LOG="${LOG}"

mkdir -p "${STACK_ROOT}/logs/panel"

OP_FINALIZED=0

die() {
  OP_FINALIZED=1
  system_update_status_write "error" "$*" 2>/dev/null || true
  echo "[dpanel] ERROR: $*" | tee -a "${LOG}" >&2
  exit 1
}

on_exit() {
  if [[ "${OP_FINALIZED}" -eq 0 ]]; then
    system_update_status_write "error" \
      "Update interrupted unexpectedly — click Update Dpanel to try again" 2>/dev/null || true
  fi
}

trap on_exit EXIT

{
  echo "[dpanel] $(date '+%Y-%m-%d %H:%M:%S') host: running update.sh (same as sudo dpanel update)"
  echo "[dpanel] Phases: sync → rebuild panel → docker up → health → nginx-reload"
} | tee -a "${LOG}" >&2

system_update_status_write "running" "Downloading & applying update…" || true

# update.sh appends to INSTALL_LOG (this file) and prints to stderr for the terminal.
rc=0
bash "${STACK_ROOT}/infra/scripts/update.sh" || rc=$?
if [[ "${rc}" -eq 0 ]]; then
  OP_FINALIZED=1
  system_update_status_write "ok" "Update complete — panel may have restarted briefly"
  echo "[dpanel] $(date '+%Y-%m-%d %H:%M:%S') Update complete" | tee -a "${LOG}" >&2
  trap - EXIT
  exit 0
fi

# update.sh: 3 = failed and the previous version was restored, 4 = rollback failed too.
case "${rc}" in
  3) die "Update failed — the previous version was restored. See log for the cause" ;;
  4) die "Update failed and the rollback did not finish — run over SSH: sudo dpanel update-rollback" ;;
  *) die "dpanel update failed — see log" ;;
esac
