#!/usr/bin/env bash
# Runtime helpers (docs/runtimes/deploy.md, isolation.md). Sourced by _helpers.sh — do not run.
#
# Every site container carries the label dpanel.site=<domain> (plus dpanel.release / dpanel.color /
# dpanel.service), so stop / remove never depends on a compose file that may be gone.
# State and plan JSON are read and written only through lib/dpanel_runtime.py.

RT_BUILD_TIMEOUT_SEC="${RT_BUILD_TIMEOUT_SEC:-1200}"
RT_DOMAIN_RE='^[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?$'
RT_RELEASE_RE='^[0-9]{8}-[0-9]{6}-[a-z0-9]{1,7}$'

rt_py() {
  ensure_python3 >/dev/null 2>&1 || {
    echo "[dpanel] ERROR: python3 required" >&2
    return 1
  }
  STACK_ROOT="${STACK_ROOT}" "${PYBIN}" "${STACK_ROOT}/infra/scripts/lib/dpanel_runtime.py" "$@"
}

rt_has_state() {
  [[ -f "${STACK_ROOT}/data/panel/site-runtime/$(site_slug "$1").json" ]]
}

rt_state_get() {
  rt_py state-get "$1" "$2"
}

rt_name_slug() {
  local ns
  ns="$(rt_state_get "$1" nameSlug 2>/dev/null || true)"
  [[ -n "${ns}" ]] || ns="$(rt_py name-slug "$1")"
  echo "${ns}"
}

rt_compose_file() {
  echo "${STACK_ROOT}/compose.d/sites/$(site_slug "$1").yml"
}

rt_other_color() {
  if [[ "$1" == "blue" ]]; then echo "green"; else echo "blue"; fi
}

_dpanel_container_id() {
  local project cid
  project="$(_stack_project_name)"
  cid="$(docker ps -q -f "name=^${project}-nuxt\$" -f "status=running" 2>/dev/null | head -1)"
  [[ -n "${cid}" ]] && echo "${cid}"
}

_mariadb_container_id() {
  local project
  project="$(_stack_project_name)"
  docker ps -q -f "name=^${project}-mariadb\$" -f "status=running" 2>/dev/null | head -1
}

# lib/site-secrets.mjs with host node, or inside the dpanel container (same /opt/stack path).
rt_secrets() {
  if command -v node >/dev/null 2>&1; then
    STACK_ROOT="${STACK_ROOT}" node "${STACK_ROOT}/infra/scripts/lib/site-secrets.mjs" "$@"
    return $?
  fi
  local cid
  cid="$(_dpanel_container_id)"
  if [[ -z "${cid}" ]]; then
    echo "[dpanel] ERROR: node not found on this host and the dpanel container is not running" >&2
    return 1
  fi
  docker exec -i -e STACK_ROOT=/opt/stack "${cid}" node /opt/stack/infra/scripts/lib/site-secrets.mjs "$@"
}

# docker compose CLI (plugin may live outside the default path in the panel container).
_compose_cli() {
  local plugin_dirs
  plugin_dirs="$(_stack_compose_plugin_dirs)"
  if [[ -n "${plugin_dirs}" ]] && DOCKER_CLI_PLUGIN_EXTRA_DIRS="${plugin_dirs}" docker compose version &>/dev/null 2>&1; then
    DOCKER_CLI_PLUGIN_EXTRA_DIRS="${plugin_dirs}" docker compose "$@"
    return $?
  fi
  if docker compose version &>/dev/null 2>&1; then
    docker compose "$@"
    return $?
  fi
  echo "[dpanel] ERROR: docker compose plugin unavailable" >&2
  return 1
}

# docker compose -p dpsite-<nameSlug> -f compose.d/sites/<slug>.yml [-f $RT_ENV_OVERRIDE] …
site_compose() {
  local domain="$1"
  shift
  local ns file
  ns="$(rt_name_slug "${domain}")"
  file="$(rt_compose_file "${domain}")"
  local -a args=(-p "dpsite-${ns}" -f "${file}")
  if [[ -n "${RT_ENV_OVERRIDE:-}" ]]; then
    args+=(-f "${RT_ENV_OVERRIDE}")
  fi
  _compose_cli "${args[@]}" "$@"
}

# ——— global build lock (one build on the VPS at a time, deploy.md §1) ———

_site_build_lock_dir() {
  echo "${STACK_ROOT}/data/panel/.site-build.lock"
}

site_build_lock_acquire() {
  local lock owner host pid age i
  lock="$(_site_build_lock_dir)"
  mkdir -p "$(dirname "${lock}")"
  for ((i = 0; i < 500; i++)); do
    if mkdir "${lock}" 2>/dev/null; then
      echo "$(hostname 2>/dev/null || echo host):$$" >"${lock}/owner"
      return 0
    fi
    owner="$(cat "${lock}/owner" 2>/dev/null || true)"
    host="${owner%%:*}"
    pid="${owner##*:}"
    age=$(( $(date +%s) - $(stat -c %Y "${lock}" 2>/dev/null || date +%s) ))
    if [[ "${age}" -gt $((RT_BUILD_TIMEOUT_SEC + 300)) ]] \
      || { [[ "${host}" == "$(hostname 2>/dev/null || echo host)" && "${pid}" =~ ^[0-9]+$ ]] && ! kill -0 "${pid}" 2>/dev/null; }; then
      echo "[dpanel] Removing stale build lock (${owner:-unknown owner}, ${age}s old)" >&2
      rm -rf "${lock}"
      continue
    fi
    if (( i % 10 == 0 )); then
      echo "[dpanel] Waiting for another build on this VPS to finish…"
    fi
    sleep 3
  done
  return 1
}

site_build_lock_release() {
  local lock owner
  lock="$(_site_build_lock_dir)"
  owner="$(cat "${lock}/owner" 2>/dev/null || true)"
  if [[ "${owner##*:}" == "$$" ]]; then
    rm -rf "${lock}"
  fi
}

# ——— networks ———

rt_network_create() {
  local net="$1" domain="${2:-}"
  docker network inspect "${net}" >/dev/null 2>&1 && return 0
  if [[ -n "${domain}" ]]; then
    docker network create --label "dpanel.site=${domain}" "${net}" >/dev/null
  else
    docker network create "${net}" >/dev/null
  fi
}

# docker network connect that is fine when already connected.
rt_network_connect() {
  local net="$1" container="$2"
  shift 2
  local out
  [[ -n "${container}" ]] || return 0
  if out="$(docker network connect "$@" "${net}" "${container}" 2>&1)"; then
    return 0
  fi
  if printf '%s' "${out}" | grep -qiE 'already exists|already attached|is already connected'; then
    return 0
  fi
  echo "[dpanel] WARNING: cannot connect ${container} to ${net}: ${out}" >&2
  return 1
}

rt_network_disconnect() {
  local net="$1" container="$2"
  [[ -n "${container}" ]] || return 0
  docker network disconnect -f "${net}" "${container}" >/dev/null 2>&1 || true
}

# Remove a network after detaching whatever is still connected (nginx, mariadb, dpanel).
rt_network_remove() {
  local net="$1" c
  docker network inspect "${net}" >/dev/null 2>&1 || return 0
  for c in $(docker network inspect -f '{{range .Containers}}{{.Name}} {{end}}' "${net}" 2>/dev/null || true); do
    rt_network_disconnect "${net}" "${c}"
  done
  docker network rm "${net}" >/dev/null 2>&1 || true
}

# ——— containers ———

# Start one color of a release: compose file from the plan, env values from the groups
# (temporary override file, 0600, deleted right after `up`), nginx joined to the color network.
rt_up_release() {
  local domain="$1" release="$2" color="$3"
  local file net override slug rc=0
  slug="$(site_slug "${domain}")"
  file="$(rt_compose_file "${domain}")"
  mkdir -p "$(dirname "${file}")"
  net="$(rt_py compose "${domain}" "${release}" "${color}" "${file}")" || return 1
  rt_network_create "${net}" "${domain}" || return 1
  bash "${STACK_ROOT}/infra/scripts/site-network-ensure.sh" "${domain}" --prepare || return 1
  rt_network_connect "${net}" "$(_nginx_container_id)" || return 1

  override="${STACK_ROOT}/data/panel/site-env/${slug}/.run/${release}-${color}.json"
  if ! rt_secrets compose-env "${domain}" "${release}" "${color}" "${override}" >/dev/null; then
    rm -f "${override}"
    echo "[dpanel] ERROR: cannot prepare environment variables (DPANEL_SECRETS_KEY?)" >&2
    return 1
  fi
  RT_ENV_OVERRIDE="${override}" site_compose "${domain}" up -d --no-build --pull never --force-recreate || rc=$?
  rm -f "${override}"
  return "${rc}"
}

# Container ids for a site, optionally one color: rt_site_container_ids <domain> [color] [-a]
rt_site_container_ids() {
  local domain="$1" color="${2:-}" all="${3:-}"
  local -a f=(--filter "label=dpanel.site=${domain}")
  [[ -n "${color}" ]] && f+=(--filter "label=dpanel.color=${color}")
  if [[ "${all}" == "-a" ]]; then
    docker ps -aq "${f[@]}" 2>/dev/null || true
  else
    docker ps -q "${f[@]}" 2>/dev/null || true
  fi
}

rt_stop_color() {
  local domain="$1" color="$2"
  local -a ids=()
  mapfile -t ids < <(rt_site_container_ids "${domain}" "${color}")
  if [[ ${#ids[@]} -gt 0 ]]; then
    docker stop -t 10 "${ids[@]}" >/dev/null 2>&1 || true
  fi
}

# Stop every container of a site (suspend, soft delete). Images and files stay.
site_runtime_stop() {
  local domain="$1"
  local -a ids=()
  mapfile -t ids < <(rt_site_container_ids "${domain}")
  if [[ ${#ids[@]} -gt 0 ]]; then
    docker stop -t 10 "${ids[@]}" >/dev/null 2>&1 || true
    echo "[dpanel] Stopped ${#ids[@]} container(s) of ${domain}" >&2
  fi
}

# Unsuspend / restore: start the active release again (existing containers, else recreate).
site_runtime_start_active() {
  local domain="$1"
  local runtime release color
  local -a ids=()
  rt_has_state "${domain}" || return 0
  runtime="$(rt_state_get "${domain}" runtime)"
  release="$(rt_state_get "${domain}" activeRelease)"
  color="$(rt_state_get "${domain}" activeColor)"
  if [[ -z "${release}" || "${runtime}" == "static" ]]; then
    site_write_vhost "${domain}"
    return $?
  fi
  mapfile -t ids < <(docker ps -aq --filter "label=dpanel.site=${domain}" \
    --filter "label=dpanel.release=${release}" --filter "label=dpanel.color=${color}" 2>/dev/null || true)
  if [[ ${#ids[@]} -gt 0 ]]; then
    # A stopped container may point at a network removed meanwhile (Database access off) → recreate.
    if ! docker start "${ids[@]}" >/dev/null 2>&1; then
      rt_up_release "${domain}" "${release}" "${color}" || return 1
    fi
  else
    rt_up_release "${domain}" "${release}" "${color}" || return 1
  fi
  bash "${STACK_ROOT}/infra/scripts/site-network-ensure.sh" "${domain}" || true
  site_write_vhost "${domain}"
}

# Purge: containers, networks, images, compose file, runtime data. App folder is removed by the caller.
site_runtime_remove() {
  local domain="$1" slug="$2"
  local ns img
  local -a ids=() images=()
  ns="$(rt_name_slug "${domain}")"
  mapfile -t ids < <(rt_site_container_ids "${domain}" "" -a)
  if [[ ${#ids[@]} -gt 0 ]]; then
    docker rm -f "${ids[@]}" >/dev/null 2>&1 || true
  fi
  rt_network_remove "dpsite-${ns}-blue"
  rt_network_remove "dpsite-${ns}-green"
  rt_network_remove "dpsite-${ns}-db"
  mapfile -t images < <({ rt_py release-images "${domain}" 2>/dev/null || true; \
    docker images -q --filter "label=dpanel.site=${domain}" 2>/dev/null || true; } | sort -u)
  for img in "${images[@]}"; do
    if [[ -n "${img}" ]]; then docker rmi -f "${img}" >/dev/null 2>&1 || true; fi
  done
  rm -f "$(rt_compose_file "${domain}")"
  rm -f "${STACK_ROOT}/data/panel/site-runtime/${slug}.json"
  rm -rf "${STACK_ROOT}/data/panel/site-runtime/${slug}" \
    "${STACK_ROOT}/data/panel/site-env/${slug}" \
    "${STACK_ROOT}/data/sites/${slug}" \
    "${STACK_ROOT}/logs/sites/${slug}"
  echo "[dpanel] Removed containers, networks, images and runtime data of ${domain}" >&2
}

# ——— deploy steps shared by site-deploy.sh and site-rollback.sh ———

# Last lines of a container log (deploy.md §2 step 5).
rt_container_log_tail() {
  local container="$1" lines="${2:-60}"
  echo "[dpanel] ---- last ${lines} log lines of ${container} ----"
  docker logs --tail "${lines}" "${container}" 2>&1 || true
  echo "[dpanel] ----"
}

# Step 5: public service and services with health.path answer over HTTP from nginx;
# workers / php only have to stay running.
rt_health_check() {
  local domain="$1" release="$2" color="$3"
  local nginx name public port image pull container hpath htimeout _c _d _t _m _cpu need url state runtime
  nginx="$(_nginx_container_id)"
  [[ -n "${nginx}" ]] || { echo "[dpanel] ERROR: nginx container is not running"; return 1; }
  runtime="$(rt_py plan-get "${domain}" "${release}" runtime)"
  while IFS=$'\x1f' read -r name public port image pull container hpath htimeout _c _d _t _m _cpu; do
    [[ -n "${name}" ]] || continue
    if [[ "${runtime}" == "php" || -z "${port}" || ( "${public}" != "1" && -z "${hpath}" ) ]]; then
      sleep 3
      state="$(docker inspect -f '{{.State.Status}} {{.State.Restarting}}' "${container}" 2>/dev/null || echo missing)"
      if [[ "${state}" != "running false" ]]; then
        echo "[dpanel] ERROR: service ${name} is not running (${state})"
        rt_container_log_tail "${container}" 60
        return 1
      fi
      echo "[dpanel] ${name}: running"
      continue
    fi
    need=0
    [[ -n "${hpath}" ]] && need=1
    url="http://${container}:${port}${hpath:-/}"
    echo "[dpanel] Health check ${name}: ${url} (timeout ${htimeout}s)"
    if ! rt_py wait-http "${nginx}" "${url}" "${htimeout}" "${need}"; then
      if [[ "${need}" == "1" ]]; then
        echo "[dpanel] ERROR: ${name} did not return 2xx/3xx on ${hpath} within ${htimeout}s"
      else
        echo "[dpanel] ERROR: ${name} did not answer on port ${port} within ${htimeout}s — App must listen on 0.0.0.0:${port}"
      fi
      rt_container_log_tail "${container}" 60
      return 1
    fi
  done < <(rt_py plan-services "${domain}" "${release}" "${color}")
}

# Upstream nginx proxies to (container:port of the public service).
rt_public_upstream() {
  local domain="$1" release="$2" color="$3"
  local name public port _rest container
  while IFS=$'\x1f' read -r name public port _i _p container _rest; do
    if [[ "${public}" == "1" ]]; then
      echo "${container}:${port}"
      return 0
    fi
  done < <(rt_py plan-services "${domain}" "${release}" "${color}")
  return 1
}

# Step 7: point the vhost at the new upstream; nginx -t failure restores the old vhost.
# Usage: rt_switch_vhost <domain> proxy|fastcgi|static <upstream-or-root> [spa (static) | doc-root (fastcgi)]
rt_switch_vhost() {
  local domain="$1" kind="$2" target="$3" spa="${4:-0}" doc_root="${4:-public}"
  local conf backup rc=0
  conf="${STACK_ROOT}/infra/nginx/conf.d/${domain}.conf"
  backup="$(mktemp)"
  if [[ -f "${conf}" ]]; then cp -f "${conf}" "${backup}"; else : >"${backup}"; fi
  case "${kind}" in
    proxy) write_nginx_proxy_site "${domain}" "${target}" || rc=1 ;;
    fastcgi) write_nginx_fastcgi_site "${domain}" "${target}" "${doc_root}" || rc=1 ;;
    static) write_nginx_static_site "${domain}" "${target}" "${spa}" || rc=1 ;;
    *) rc=1 ;;
  esac
  if [[ "${rc}" -eq 0 ]] && nginx_test_stack 1 && nginx_reload_stack; then
    rm -f "${backup}"
    return 0
  fi
  echo "[dpanel] ERROR: nginx rejected the new vhost — previous vhost restored"
  nginx_test_stack 0 2>&1 | tail -5 || true
  if [[ -s "${backup}" ]]; then cp -f "${backup}" "${conf}"; else rm -f "${conf}"; fi
  rm -f "${backup}"
  nginx_reload_stack 2>/dev/null || true
  return 1
}

# Step 8 + 10 cleanup: activate, write cron, remove images / static folders of dropped releases.
rt_activate_release() {
  local domain="$1" release="$2" color="$3" upstream="$4" static_root="$5" spa="$6" doc_root="${7:-}"
  local kind value out
  out="$(rt_py activate "${domain}" "${release}" "${color}" "${upstream}" "${static_root}" "${spa}" "${doc_root}")" || return 1
  rt_py cron-write "${domain}" "${release}" "${color}" || echo "[dpanel] WARNING: could not write cron.json"
  while IFS=$'\x1f' read -r kind value; do
    [[ -n "${kind}" ]] || continue
    if [[ "${kind}" == "image" ]]; then
      if docker rmi "${value}" >/dev/null 2>&1; then echo "[dpanel] Removed old image ${value}"; fi
    elif [[ "${kind}" == "release" && "${value}" =~ ${RT_RELEASE_RE} ]]; then
      rm -rf "${STACK_ROOT}/apps/${domain}/.releases/${value}"
    fi
  done <<<"${out}"
}
