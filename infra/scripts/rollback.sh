#!/usr/bin/env bash
# Restore the stack to the state saved before `dpanel update` (snapshot from update.sh).
#
#   rollback.sh <snapshot-dir>       called by update.sh when an update fails
#   sudo dpanel rollback [id]        by hand: latest (or given) snapshot
#
# update.sh copies this file INTO the snapshot and runs that copy, so it works even when the
# scripts in /opt/stack are half-updated. Best effort: every step runs, failures are reported.
#
# Snapshot (data/update-backups/<id>/):
#   code/          stack files the update overwrites (no data/, apps/, logs/, compose.d/, .env)
#   .env, CREDENTIALS.txt, compose.d/
#   panel-app/     apps/<PANEL_DOMAIN> (hardlinked — the update replaces files, never edits them)
#   data/          data/panel files the update edits (api-keys.json, version.json, site-env/)
#   images.txt     "<service> <image name> <image id>" of the running stack (ids tagged
#                  dpanel-rollback/<service>:<id> so no prune removes them)
#   meta.env, rollback.sh, .complete
#
# DPANEL_ROLLBACK_KEEP_SITES=1 (rollback asked by a person: Dashboard button, dpanel
# rollback): days may have passed since the snapshot, so everything that changes with
# normal use stays as it is now — .env, CREDENTIALS.txt, compose.d/, site vhosts, api-keys.json,
# site-env/. Otherwise sites, keys and secrets created after the update would be lost.
# Without it (update.sh rolling back its own failure) those are restored too.
#
# Site containers (compose projects dpsite-*), apps/<domain>, databases and site state are
# never touched by the update, so they are not part of the snapshot.
set -uo pipefail
# A dropped SSH session must not stop the restore halfway.
trap '' HUP

SNAP="${1:-}"
INSTALL_LOG="${INSTALL_LOG:-/var/log/dpanel-update.log}"
KEEP_SITES="${DPANEL_ROLLBACK_KEEP_SITES:-0}"

log() {
  local line="[dpanel] $(date '+%Y-%m-%d %H:%M:%S') rollback: $*"
  printf '%s\n' "${line}" >> "${INSTALL_LOG}" 2>/dev/null || true
  printf '%s\n' "${line}" >&2 2>/dev/null || true
}

[[ "${EUID:-0}" -eq 0 ]] || { log "ERROR: run as root"; exit 1; }
[[ -n "${SNAP}" && -d "${SNAP}" ]] || { log "ERROR: snapshot folder missing: ${SNAP:-?}"; exit 1; }
SNAP="$(cd "${SNAP}" && pwd)"
[[ -f "${SNAP}/.complete" && -f "${SNAP}/meta.env" ]] || { log "ERROR: ${SNAP} is not a complete snapshot"; exit 1; }

# shellcheck source=/dev/null
source "${SNAP}/meta.env"
STACK_ROOT="${SNAP_STACK_ROOT:?}"
PROJECT="${SNAP_PROJECT:-dpanel}"
PANEL_DOMAIN="${SNAP_PANEL_DOMAIN:-}"
SNAP_ID="$(basename "${SNAP}")"
FAILED=0

step() {
  local msg="$1"
  shift
  if "$@"; then
    return 0
  fi
  FAILED=1
  log "WARNING: ${msg} failed"
  return 0
}

log "Restoring snapshot ${SNAP_ID} (version ${SNAP_VERSION:-?}, taken ${SNAP_CREATED:-?})"

# 1. Stack files — --delete removes files the update added; excluded paths are protected.
CODE_EXCLUDES=()
[[ "${KEEP_SITES}" == 1 ]] && CODE_EXCLUDES=(--exclude '/infra/nginx/conf.d/')
step "restore stack files" rsync -a --delete "${CODE_EXCLUDES[@]}" \
  --exclude '.git' --exclude 'node_modules' --exclude '.output' --exclude '.nuxt' \
  --exclude '.env' --exclude 'data/' --exclude 'apps/' --exclude 'logs/' \
  --exclude 'compose.d/' --exclude 'CREDENTIALS.txt' \
  "${SNAP}/code/" "${STACK_ROOT}/"

# Current .env stays; only the version number goes back.
restore_env_version() {
  local line
  line="$(grep -E '^DPANEL_VERSION=' "${SNAP}/.env" | head -1)"
  [[ -z "${line}" ]] || sed -i "s|^DPANEL_VERSION=.*|${line}|" "${STACK_ROOT}/.env"
}
if [[ "${KEEP_SITES}" == 1 ]]; then
  step "restore version in .env" restore_env_version
else
  step "restore .env" cp -a "${SNAP}/.env" "${STACK_ROOT}/.env"
  if [[ -f "${SNAP}/CREDENTIALS.txt" ]]; then
    step "restore CREDENTIALS.txt" cp -a "${SNAP}/CREDENTIALS.txt" "${STACK_ROOT}/CREDENTIALS.txt"
  fi
  if [[ -d "${SNAP}/compose.d" ]]; then
    mkdir -p "${STACK_ROOT}/compose.d"
    step "restore compose.d" rsync -a --delete "${SNAP}/compose.d/" "${STACK_ROOT}/compose.d/"
  fi
fi

# 2. Panel data the update edits.
restore_data_file() {
  local name="$1"
  if [[ -f "${SNAP}/data/${name}" ]]; then
    cp -a "${SNAP}/data/${name}" "${STACK_ROOT}/data/panel/${name}"
  else
    rm -f "${STACK_ROOT}/data/panel/${name}"
  fi
}
step "restore version.json" restore_data_file version.json
[[ "${KEEP_SITES}" == 1 ]] || step "restore api-keys.json" restore_data_file api-keys.json
if [[ "${KEEP_SITES}" != 1 && -d "${SNAP}/data/site-env" ]]; then
  step "restore site-env" rsync -a --delete "${SNAP}/data/site-env/" "${STACK_ROOT}/data/panel/site-env/"
fi

# 3. Built panel (hardlinked copy back; the snapshot stays usable for another rollback).
restore_panel_app() {
  local dst="${STACK_ROOT}/apps/${PANEL_DOMAIN}" tmp="${STACK_ROOT}/apps/.${PANEL_DOMAIN}.rollback"
  rm -rf "${tmp}"
  cp -al "${SNAP}/panel-app" "${tmp}" 2>/dev/null || { rm -rf "${tmp}"; cp -a "${SNAP}/panel-app" "${tmp}"; } || return 1
  rm -rf "${dst}"
  mv "${tmp}" "${dst}"
}
if [[ -n "${PANEL_DOMAIN}" && -d "${SNAP}/panel-app" ]]; then
  step "restore built panel" restore_panel_app
fi

chmod +x "${STACK_ROOT}/infra/scripts/"*.sh 2>/dev/null || true
ln -sf "${STACK_ROOT}/infra/scripts/dpanel-cli.sh" /usr/local/bin/dpanel 2>/dev/null || true

# 4. Images: point every service's image name back at the image it ran before. The image the
#    name pointed at (built by the failed update) is remembered for cleanup in step 8.
declare -A OLD_IMAGES=()
FAILED_IMAGES=()
if [[ -f "${SNAP}/images.txt" ]]; then
  while read -r svc name img; do
    [[ -n "${svc}" && -n "${name}" && -n "${img}" ]] || continue
    OLD_IMAGES["${img}"]=1
    current="$(docker image inspect -f '{{.Id}}' "${name}" 2>/dev/null || true)"
    [[ -n "${current}" && "${current}" != "${img}" ]] && FAILED_IMAGES+=("${current}")
    if docker image inspect "${img}" >/dev/null 2>&1; then
      step "tag image of ${svc}" docker tag "${img}" "${name}"
    else
      FAILED=1
      log "WARNING: old image of ${svc} (${img}) is gone — compose will use what is there"
    fi
  done < "${SNAP}/images.txt"
fi

# 5. Containers of the main stack with the restored compose files (old helpers, no build).
restart_stack() {
  cd "${STACK_ROOT}" || return 1
  STACK_ROOT="${STACK_ROOT}" bash -c '
    set -uo pipefail
    source "${STACK_ROOT}/infra/scripts/_helpers.sh" >/dev/null 2>&1 || exit 1
    # The panel folder was replaced: a container that is not recreated keeps the deleted one
    # (same image + same .env → plain `up -d` leaves it running the newer version).
    stack_compose up -d --no-build --no-deps --force-recreate dpanel || true
    stack_compose up -d --no-build --remove-orphans || exit 1
    # Single-file mounts keep the replaced file until a restart.
    stack_compose restart phpmyadmin || true
  ' >> "${INSTALL_LOG}" 2>&1
}
log "Starting the previous containers…"
step "docker compose up (previous version)" restart_stack

# 6. nginx: site networks (lost when nginx is recreated), then reload.
if [[ -f "${STACK_ROOT}/infra/scripts/site-network-ensure.sh" ]]; then
  STACK_ROOT="${STACK_ROOT}" bash "${STACK_ROOT}/infra/scripts/site-network-ensure.sh" >> "${INSTALL_LOG}" 2>&1 \
    || log "WARNING: site-network-ensure reported a problem"
fi
if docker exec "${PROJECT}-nginx" nginx -t >> "${INSTALL_LOG}" 2>&1; then
  docker exec "${PROJECT}-nginx" nginx -s reload >/dev/null 2>&1 || docker restart "${PROJECT}-nginx" >/dev/null 2>&1 || true
else
  FAILED=1
  log "WARNING: nginx -t failed after restore — see ${INSTALL_LOG}"
fi

# Kept vhosts were written by the newer version: write them again with the restored scripts.
if [[ "${KEEP_SITES}" == 1 ]]; then
  log "Rewriting nginx vhosts…"
  regenerate_vhosts() {
    STACK_ROOT="${STACK_ROOT}" bash "${STACK_ROOT}/infra/scripts/nginx-reload.sh" >> "${INSTALL_LOG}" 2>&1
  }
  step "nginx-reload" regenerate_vhosts
fi

# 7. Panel must answer again.
panel_ok=0
for _ in $(seq 1 90); do
  status="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "${PROJECT}-nuxt" 2>/dev/null || echo missing)"
  if [[ "${status}" == "healthy" ]]; then
    panel_ok=1
    break
  fi
  sleep 1
done

# 8. Images built by the failed update: the ones the restored names pointed at, plus images of
#    this stack project (services the failed version added). Never one a container still uses,
#    one of the restored images, or one kept by a snapshot tag (dpanel-rollback/…).
remove_failed_images() {
  local id tags removed=0
  local -A seen=()
  for id in "${FAILED_IMAGES[@]}" \
    $(docker images -q --no-trunc --filter "label=com.docker.compose.project=${PROJECT}" 2>/dev/null || true); do
    [[ -n "${id}" && -z "${seen[${id}]:-}" ]] || continue
    seen["${id}"]=1
    [[ -z "${OLD_IMAGES[${id}]:-}" ]] || continue
    [[ -z "$(docker ps -aq --filter "ancestor=${id}" 2>/dev/null)" ]] || continue
    tags="$(docker image inspect -f '{{join .RepoTags " "}}' "${id}" 2>/dev/null || true)"
    [[ "${tags}" != *dpanel-rollback/* ]] || continue
    if [[ -n "${tags}" ]]; then
      # shellcheck disable=SC2086
      docker rmi ${tags} >/dev/null 2>&1 && removed=$((removed + 1))
    else
      docker rmi "${id}" >/dev/null 2>&1 && removed=$((removed + 1))
    fi
  done
  [[ "${removed}" -eq 0 ]] || log "Removed ${removed} image(s) built by the failed update"
}
remove_failed_images || true

systemctl start unattended-upgrades.service unattended-upgrades.timer 2>/dev/null || true

if [[ "${panel_ok}" -eq 1 ]]; then
  if [[ "${FAILED}" -eq 1 ]]; then
    log "Panel is back on version ${SNAP_VERSION:-?}, but some steps reported warnings (above)"
  else
    log "Done — previous version ${SNAP_VERSION:-?} restored, panel is healthy"
  fi
  exit 0
fi
log "ERROR: panel is not healthy after rollback — check: sudo dpanel status; sudo dpanel logs dpanel"
log "Snapshot kept at ${SNAP} — retry: sudo dpanel rollback ${SNAP_ID}"
exit 1
