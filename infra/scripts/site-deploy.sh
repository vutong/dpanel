#!/usr/bin/env bash
# Usage: site-deploy.sh <domain> <release>
#
# Steps 3–10 of docs/runtimes/deploy.md §2. Steps 1–2 (git, dpanel.yml → plan) ran in the panel,
# which wrote data/panel/site-runtime/<slug>/plans/<release>.json and the release record
# (status "building"). Re-running from SSH with an existing plan deploys that plan again.
# The running release is not touched until the new one is healthy; any failure keeps it.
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
APP_DIR="${STACK_ROOT}/apps/${DOMAIN}"
RELEASE_LOG_DIR="${STACK_ROOT}/logs/sites/${SLUG}"
mkdir -p "${RELEASE_LOG_DIR}"
# Copy of this deploy's output (architecture.md §4); the panel log viewer reads stdout.
exec > >(tee -a "${RELEASE_LOG_DIR}/deploy-${RELEASE}.log") 2>&1

FINALIZED=0
STARTED_COLOR=""
HAVE_BUILD_LOCK=0

log() { echo "[dpanel] $(date '+%Y-%m-%d %H:%M:%S') $*"; }
status() { site_op_status_write "${DOMAIN}" "deploy" "running" "$1" || true; }

fail() {
  local msg="$1"
  FINALIZED=1
  log "ERROR: ${msg}"
  rt_py release-set "${DOMAIN}" "${RELEASE}" failed "${msg}" || true
  # Stop what this deploy started, unless it is the color still serving traffic.
  if [[ -n "${STARTED_COLOR}" && "${STARTED_COLOR}" != "${ACTIVE_COLOR:-}" ]]; then
    rt_stop_color "${DOMAIN}" "${STARTED_COLOR}"
  fi
  [[ "${HAVE_BUILD_LOCK}" -eq 1 ]] && site_build_lock_release
  site_op_status_write "${DOMAIN}" "deploy" "error" "${msg}" || true
  log "Previous release keeps running."
  exit 1
}

on_exit() {
  local rc=$?
  rm -f "${STACK_ROOT}/data/panel/site-env/${SLUG}/.run/${RELEASE}-"*.json 2>/dev/null || true
  [[ "${HAVE_BUILD_LOCK}" -eq 1 ]] && site_build_lock_release
  if [[ "${FINALIZED}" -eq 0 ]]; then
    FINALIZED=1
    rt_py release-set "${DOMAIN}" "${RELEASE}" failed "Deploy interrupted (exit ${rc})" || true
    site_op_status_write "${DOMAIN}" "deploy" "error" "Deploy interrupted — previous release keeps running" || true
  fi
}
trap on_exit EXIT

RUNTIME="$(rt_py plan-get "${DOMAIN}" "${RELEASE}" runtime)" || fail "Plan ${RELEASE} not found — deploy from the panel"
ACTIVE_COLOR="$(rt_state_get "${DOMAIN}" activeColor)"
ACTIVE_RELEASE="$(rt_state_get "${DOMAIN}" activeRelease)"
if [[ "${RUNTIME}" == "php" ]]; then
  NEW_COLOR="blue"
else
  NEW_COLOR="$(rt_other_color "${ACTIVE_COLOR}")"
fi
rt_py release-set "${DOMAIN}" "${RELEASE}" building "" "${NEW_COLOR}" || fail "Release ${RELEASE} is not in the site state"
log "Deploy ${DOMAIN} release ${RELEASE} (runtime ${RUNTIME}, color ${NEW_COLOR}; active: ${ACTIVE_RELEASE:-none})"

# ——— static runtime: build into apps/<domain>/.releases/<release>/, switch nginx root ———
deploy_static() {
  local build output real_app real_out rel_dir root spa mem_args=()
  build="$(rt_py plan-get "${DOMAIN}" "${RELEASE}" static.build)"
  output="$(rt_py plan-get "${DOMAIN}" "${RELEASE}" static.output)"
  spa="$(rt_py plan-get "${DOMAIN}" "${RELEASE}" static.spa)"

  if [[ -n "${build}" ]]; then
    status "Building static files…"
    site_build_lock_acquire || fail "Another build kept the VPS build lock too long"
    HAVE_BUILD_LOCK=1
    local mem
    mem="$(_site_ceiling_memory "${DOMAIN}")"
    [[ -n "${mem}" ]] && mem_args=(--memory "${mem}m")
    log "Build: ${build}"
    if ! run_with_timeout "${RT_BUILD_TIMEOUT_SEC}" docker run --rm \
      --label "dpanel.site=${DOMAIN}" --label "dpanel.build=${RELEASE}" \
      "${mem_args[@]}" --security-opt no-new-privileges:true \
      -v "${APP_DIR}:/src" -w /src node:22-alpine sh -c "${build}"; then
      fail "Static build failed or took longer than $((RT_BUILD_TIMEOUT_SEC / 60)) minutes"
    fi
    site_build_lock_release
    HAVE_BUILD_LOCK=0
  fi

  real_app="$(realpath -e "${APP_DIR}")" || fail "apps/${DOMAIN} is missing"
  real_out="$(realpath -e "${output}" 2>/dev/null)" || fail "Output folder ${output#"${APP_DIR}"/} does not exist after the build"
  if [[ "${real_out}" != "${real_app}" && "${real_out}" != "${real_app}/"* ]]; then
    fail "static.output resolves outside the repository"
  fi
  if [[ "${real_out}" == "${real_app}/.releases"* || "${real_out}" == "${real_app}/.git"* ]]; then
    fail "static.output cannot be .releases or .git"
  fi
  [[ -f "${real_out}/index.html" ]] || log "WARNING: ${output#"${APP_DIR}"/}/index.html not found"

  rel_dir="${APP_DIR}/.releases/${RELEASE}"
  rm -rf "${rel_dir}"
  mkdir -p "${rel_dir}"
  status "Publishing files…"
  tar -C "${real_out}" --exclude=./.git --exclude=./.releases --exclude=./node_modules -cf - . \
    | tar -C "${rel_dir}" --no-same-owner -xf - || fail "Copying the build output failed"
  chmod -R a+rX "${rel_dir}" 2>/dev/null || true

  root="/var/www/apps/${DOMAIN}/.releases/${RELEASE}"
  status "Switching nginx…"
  site_ops_lock_acquire
  if ! rt_switch_vhost "${DOMAIN}" static "${root}" "${spa}"; then
    site_ops_lock_release
    rm -rf "${rel_dir}"
    fail "nginx rejected the new configuration"
  fi
  site_ops_lock_release
  rt_activate_release "${DOMAIN}" "${RELEASE}" "${NEW_COLOR}" "" "${root}" "${spa}" || fail "Could not record the active release"
}

# Memory ceiling of the whole site (data/panel/site-resources/<slug>.json), MB or empty.
_site_ceiling_memory() {
  local f="${STACK_ROOT}/data/panel/site-resources/$(site_slug "$1").json"
  [[ -f "${f}" ]] || return 0
  "${PYBIN}" -c "
import json, sys
try:
    m = int(json.load(open(sys.argv[1])).get('memoryMb') or 0)
except Exception:
    m = 0
print(m if m > 0 else '')
" "${f}" 2>/dev/null || true
}

# Private registry login with the site's own DOCKER_CONFIG (deploy.md §5). Token only via stdin.
registry_login() {
  local info server user docker_config
  info="$(rt_py settings-get "${DOMAIN}" registry)"
  [[ -n "${info}" ]] || return 0
  IFS=$'\x1f' read -r server user <<<"${info}"
  docker_config="${STACK_ROOT}/data/sites/${SLUG}/docker"
  mkdir -p "${docker_config}"
  chmod 700 "${docker_config}"
  log "Registry login ${server} as ${user}"
  if ! rt_secrets registry-token "${DOMAIN}" | DOCKER_CONFIG="${docker_config}" docker login "${server}" -u "${user}" --password-stdin >/dev/null; then
    fail "Registry login to ${server} failed — check the registry token on the site page"
  fi
}

# ——— container runtimes ———
deploy_containers() {
  local name public port image pull container hpath htimeout ctx dockerfile target mem cpus
  local -a bargs=() label=()
  local logged_in=0

  status "Building images…"
  while IFS=$'\x1f' read -r name public port image pull container hpath htimeout ctx dockerfile target mem cpus; do
    [[ -n "${name}" ]] || continue
    if [[ "${pull}" == "1" ]]; then
      if [[ "${logged_in}" -eq 0 ]]; then
        registry_login
        logged_in=1
      fi
      status "Pulling ${image}…"
      log "Pull ${image}"
      if ! DOCKER_CONFIG="${STACK_ROOT}/data/sites/${SLUG}/docker" run_with_timeout "${RT_BUILD_TIMEOUT_SEC}" docker pull "${image}"; then
        fail "Could not pull ${image} — check the tag and the registry token"
      fi
      continue
    fi
    if [[ "${HAVE_BUILD_LOCK}" -eq 0 ]]; then
      site_build_lock_acquire || fail "Another build kept the VPS build lock too long"
      HAVE_BUILD_LOCK=1
    fi
    mapfile -d '' -t bargs < <(rt_py build-args "${DOMAIN}" "${RELEASE}" "${name}") || fail "Invalid build settings for ${name}"
    [[ ${#bargs[@]} -gt 0 ]] || fail "Service ${name} has no build settings"
    label=()
    # The shared PHP preset image is not per site — no site label (purge must not delete it).
    [[ "${image}" == dpsite/* ]] && label=(--label "dpanel.site=${DOMAIN}")
    if [[ -z "${BUILDKIT_MODE:-}" ]]; then
      # BuildKit needs the buildx plugin (docker-cli-buildx in the panel image). Panels built
      # before it was added fall back to the classic builder instead of failing every build.
      if docker buildx version >/dev/null 2>&1; then
        BUILDKIT_MODE=1
      else
        BUILDKIT_MODE=0
        log "WARNING: docker buildx is missing — using the classic builder (RUN --mount and other BuildKit-only Dockerfile features will fail). Fix: sudo dpanel update"
      fi
    fi
    status "Building ${name}…"
    log "docker build ${name} → ${image}"
    if ! DOCKER_BUILDKIT="${BUILDKIT_MODE}" run_with_timeout "${RT_BUILD_TIMEOUT_SEC}" docker build --pull=false \
      "${label[@]}" -t "${image}" "${bargs[@]}"; then
      fail "Build of ${name} failed or took longer than $((RT_BUILD_TIMEOUT_SEC / 60)) minutes"
    fi
  done < <(rt_py plan-services "${DOMAIN}" "${RELEASE}" "${NEW_COLOR}")
  if [[ "${HAVE_BUILD_LOCK}" -eq 1 ]]; then
    site_build_lock_release
    HAVE_BUILD_LOCK=0
  fi

  # Step 4
  status "Starting containers…"
  STARTED_COLOR="${NEW_COLOR}"
  # PHP has no second color: the same container is recreated (short interruption, D7).
  [[ "${RUNTIME}" == "php" ]] && STARTED_COLOR=""
  rt_up_release "${DOMAIN}" "${RELEASE}" "${NEW_COLOR}" || fail "docker compose up failed"
  rt_py release-set "${DOMAIN}" "${RELEASE}" starting || true

  # Step 5
  status "Health check…"
  rt_health_check "${DOMAIN}" "${RELEASE}" "${NEW_COLOR}" || fail "Health check failed — see the log above"

  # Step 6
  status "Running preSwitch hooks…"
  rt_py run-hooks "${DOMAIN}" "${RELEASE}" preSwitch "${NEW_COLOR}" || fail "preSwitch hook failed"

  # Step 7
  local upstream kind="proxy" doc_root=""
  upstream="$(rt_public_upstream "${DOMAIN}" "${RELEASE}" "${NEW_COLOR}")" || fail "No public service in plan"
  if [[ "${RUNTIME}" == "php" ]]; then
    kind="fastcgi"
    doc_root="$(rt_py plan-get "${DOMAIN}" "${RELEASE}" php.docRoot)" || fail "Plan ${RELEASE} not found"
  fi
  status "Switching nginx…"
  site_ops_lock_acquire
  if ! rt_switch_vhost "${DOMAIN}" "${kind}" "${upstream}" "${doc_root}"; then
    site_ops_lock_release
    fail "nginx rejected the new configuration"
  fi
  site_ops_lock_release

  # Step 8
  rt_activate_release "${DOMAIN}" "${RELEASE}" "${NEW_COLOR}" "${upstream}" "" 0 "${doc_root}" || fail "Could not record the active release"
  FINALIZED=1
  log "Release ${RELEASE} is live (${upstream})"

  # Step 9
  if [[ "${RUNTIME}" != "php" && -n "${ACTIVE_COLOR}" && "${ACTIVE_COLOR}" != "${NEW_COLOR}" ]]; then
    status "Stopping previous release…"
    sleep 10
    rt_stop_color "${DOMAIN}" "${ACTIVE_COLOR}"
    log "Stopped ${ACTIVE_COLOR} containers"
  fi

  # Step 10
  status "Running postDeploy hooks…"
  if ! rt_py run-hooks "${DOMAIN}" "${RELEASE}" postDeploy "${NEW_COLOR}"; then
    log "WARNING: a postDeploy hook failed — the new release stays live"
  fi
}

if [[ "${RUNTIME}" == "static" ]]; then
  deploy_static
  FINALIZED=1
else
  deploy_containers
fi

if [[ "${RUNTIME}" == "php" ]]; then
  site_fix_permissions "${DOMAIN}" quick || log "WARNING: some files could not be chowned — use Fix permissions"
fi
bash "${STACK_ROOT}/infra/scripts/site-network-ensure.sh" "${DOMAIN}" || log "WARNING: network check reported a problem"
site_op_status_write "${DOMAIN}" "deploy" "ok" "Release ${RELEASE} is live" || true
log "Done."
