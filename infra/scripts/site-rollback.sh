#!/usr/bin/env bash
# Usage: site-rollback.sh <domain> <release>
#
# Rollback (docs/runtimes/deploy.md §3): steps 4–9 with the saved plan and the images / static
# folder of that release. No build, no preSwitch hook, current env group values.
# Also used to re-apply env groups or resources to the active release ("Apply now").
set -euo pipefail

STACK_ROOT="${STACK_ROOT:-/opt/stack}"
# shellcheck source=_helpers.sh
source "${STACK_ROOT}/infra/scripts/_helpers.sh"
ensure_python3 >/dev/null || { echo "[dpanel] python3 required" >&2; exit 2; }

DOMAIN="${1:-}"
RELEASE="${2:-}"
[[ "${DOMAIN}" =~ ${RT_DOMAIN_RE} ]] || { echo "[dpanel] Invalid domain" >&2; exit 2; }
[[ "${RELEASE}" =~ ${RT_RELEASE_RE} ]] || { echo "[dpanel] Invalid release id" >&2; exit 2; }
rt_has_state "${DOMAIN}" || { echo "[dpanel] ${DOMAIN} has no runtime state" >&2; exit 2; }

SLUG="$(site_slug "${DOMAIN}")"
FINALIZED=0
STARTED_COLOR=""

log() { echo "[dpanel] $(date '+%Y-%m-%d %H:%M:%S') $*"; }
status() { site_op_status_write "${DOMAIN}" "rollback" "running" "$1" || true; }

fail() {
  FINALIZED=1
  log "ERROR: $1"
  if [[ -n "${STARTED_COLOR}" && "${STARTED_COLOR}" != "${ACTIVE_COLOR:-}" ]]; then
    rt_stop_color "${DOMAIN}" "${STARTED_COLOR}"
  fi
  site_op_status_write "${DOMAIN}" "rollback" "error" "$1" || true
  log "The active release keeps running."
  exit 1
}

on_exit() {
  local rc=$?
  rm -f "${STACK_ROOT}/data/panel/site-env/${SLUG}/.run/${RELEASE}-"*.json 2>/dev/null || true
  if [[ "${FINALIZED}" -eq 0 ]]; then
    site_op_status_write "${DOMAIN}" "rollback" "error" "Rollback interrupted (exit ${rc})" || true
  fi
}
trap on_exit EXIT

RUNTIME="$(rt_py plan-get "${DOMAIN}" "${RELEASE}" runtime)" || fail "Plan of ${RELEASE} was removed"
REL_STATUS="$(rt_py release-get "${DOMAIN}" "${RELEASE}" status)"
[[ "${REL_STATUS}" == "previous" || "${REL_STATUS}" == "active" ]] || fail "Release ${RELEASE} cannot be used (status ${REL_STATUS:-missing})"
ACTIVE_COLOR="$(rt_state_get "${DOMAIN}" activeColor)"
ACTIVE_RELEASE="$(rt_state_get "${DOMAIN}" activeRelease)"
log "Rollback / apply ${DOMAIN} → ${RELEASE} (runtime ${RUNTIME}; active ${ACTIVE_RELEASE:-none})"

if [[ "${RUNTIME}" == "static" ]]; then
  dir="${STACK_ROOT}/apps/${DOMAIN}/.releases/${RELEASE}"
  [[ -d "${dir}" ]] || fail "Files of ${RELEASE} were removed"
  spa="$(rt_py plan-get "${DOMAIN}" "${RELEASE}" static.spa)"
  root="/var/www/apps/${DOMAIN}/.releases/${RELEASE}"
  status "Switching nginx…"
  site_ops_lock_acquire
  if ! rt_switch_vhost "${DOMAIN}" static "${root}" "${spa}"; then
    site_ops_lock_release
    fail "nginx rejected the configuration"
  fi
  site_ops_lock_release
  rt_activate_release "${DOMAIN}" "${RELEASE}" "${ACTIVE_COLOR:-blue}" "" "${root}" "${spa}" || fail "Could not record the active release"
  FINALIZED=1
  site_op_status_write "${DOMAIN}" "rollback" "ok" "Release ${RELEASE} is live" || true
  log "Done."
  exit 0
fi

if [[ "${RUNTIME}" == "php" ]]; then
  NEW_COLOR="blue"
else
  NEW_COLOR="$(rt_other_color "${ACTIVE_COLOR}")"
fi

# Images must still exist (pulled images may be pulled again; local builds are never rebuilt).
status "Checking images…"
while IFS=$'\x1f' read -r name _public _port image pull _rest; do
  [[ -n "${name}" ]] || continue
  if docker image inspect "${image}" >/dev/null 2>&1; then
    continue
  fi
  if [[ "${pull}" == "1" ]]; then
    log "Pull ${image}"
    DOCKER_CONFIG="${STACK_ROOT}/data/sites/${SLUG}/docker" run_with_timeout "${RT_BUILD_TIMEOUT_SEC}" docker pull "${image}" \
      || fail "Image ${image} is gone and could not be pulled"
  else
    fail "Image ${image} of ${RELEASE} was removed — deploy again instead"
  fi
done < <(rt_py plan-services "${DOMAIN}" "${RELEASE}" "${NEW_COLOR}")

status "Starting containers…"
STARTED_COLOR="${NEW_COLOR}"
[[ "${RUNTIME}" == "php" ]] && STARTED_COLOR=""
rt_up_release "${DOMAIN}" "${RELEASE}" "${NEW_COLOR}" || fail "docker compose up failed"

status "Health check…"
rt_health_check "${DOMAIN}" "${RELEASE}" "${NEW_COLOR}" || fail "Health check failed — see the log above"

upstream="$(rt_public_upstream "${DOMAIN}" "${RELEASE}" "${NEW_COLOR}")" || fail "No public service in plan"
kind="proxy"
doc_root=""
if [[ "${RUNTIME}" == "php" ]]; then
  kind="fastcgi"
  # PHP runs the files on disk (bind mount), which rollback does not change: keep the document
  # root of what is checked out now, not the one recorded in the older plan.
  doc_root="$(rt_state_get "${DOMAIN}" activeDocRoot)"
  [[ -n "${doc_root}" ]] || doc_root="$(rt_py plan-get "${DOMAIN}" "${RELEASE}" php.docRoot)"
fi
status "Switching nginx…"
site_ops_lock_acquire
if ! rt_switch_vhost "${DOMAIN}" "${kind}" "${upstream}" "${doc_root}"; then
  site_ops_lock_release
  fail "nginx rejected the configuration"
fi
site_ops_lock_release

rt_activate_release "${DOMAIN}" "${RELEASE}" "${NEW_COLOR}" "${upstream}" "" 0 "${doc_root}" || fail "Could not record the active release"
FINALIZED=1
log "Release ${RELEASE} is live (${upstream})"

if [[ "${RUNTIME}" != "php" && -n "${ACTIVE_COLOR}" && "${ACTIVE_COLOR}" != "${NEW_COLOR}" ]]; then
  status "Stopping previous containers…"
  sleep 10
  rt_stop_color "${DOMAIN}" "${ACTIVE_COLOR}"
fi

bash "${STACK_ROOT}/infra/scripts/site-network-ensure.sh" "${DOMAIN}" || log "WARNING: network check reported a problem"
site_op_status_write "${DOMAIN}" "rollback" "ok" "Release ${RELEASE} is live" || true
log "Done."
