#!/usr/bin/env bash
# Usage: site-network-ensure.sh [domain] [--prepare]
#
# Idempotent network wiring (isolation.md §2, architecture.md §5):
#   - network dpanel-api exists, the dpanel container is on it with alias "dpanel";
#   - nginx is on dpsite-<nameSlug>-<activeColor> of every running site (lost when nginx is recreated);
#   - "Database access" on  → dpsite-<nameSlug>-db exists, mariadb on it (alias "mariadb"),
#                              active containers on it;
#     "Database access" off → mariadb and site containers leave that network;
#   - "Internal API" on  → active services that ask for dpanel-api join it;
#     "Internal API" off → site containers leave dpanel-api.
# --prepare: only create the networks a release needs before `docker compose up`.
# Without a domain: every online site. Called by nginx-reload.sh, health --fix and each deploy.
set -euo pipefail

STACK_ROOT="${STACK_ROOT:-/opt/stack}"
# shellcheck source=_helpers.sh
source "${STACK_ROOT}/infra/scripts/_helpers.sh"

ONLY_DOMAIN=""
PREPARE=0
for arg in "$@"; do
  case "${arg}" in
    --prepare) PREPARE=1 ;;
    -*) echo "[dpanel] Unknown option ${arg}" >&2; exit 2 ;;
    *) ONLY_DOMAIN="${arg}" ;;
  esac
done
if [[ -n "${ONLY_DOMAIN}" && ! "${ONLY_DOMAIN}" =~ ${RT_DOMAIN_RE} ]]; then
  echo "[dpanel] Invalid domain" >&2
  exit 2
fi

API_NET="dpanel-api"
NGINX_CID="$(_nginx_container_id || true)"
DPANEL_CID="$(_dpanel_container_id || true)"
MARIADB_CID="$(_mariadb_container_id || true)"

rt_network_create "${API_NET}" || { echo "[dpanel] ERROR: cannot create network ${API_NET}" >&2; exit 1; }
if [[ -n "${DPANEL_CID}" ]]; then
  rt_network_connect "${API_NET}" "${DPANEL_CID}" --alias dpanel || true
fi

ensure_site() {
  local domain="$1"
  local ns color db_net db_on api_on c
  local -a active=() api_wanted=() on_api=()
  rt_has_state "${domain}" || return 0
  ns="$(rt_name_slug "${domain}")"
  color="$(rt_state_get "${domain}" activeColor)"
  db_net="dpsite-${ns}-db"
  db_on="$(rt_py settings-get "${domain}" databaseAccess)"
  api_on="$(rt_py settings-get "${domain}" allowInternalApi)"

  if [[ "${db_on}" == "1" ]]; then
    rt_network_create "${db_net}" "${domain}" || return 1
    if [[ -n "${MARIADB_CID}" ]]; then
      rt_network_connect "${db_net}" "${MARIADB_CID}" --alias mariadb || return 1
    else
      echo "[dpanel] WARNING: mariadb is not running — ${domain} cannot reach the database yet" >&2
    fi
  fi
  [[ "${PREPARE}" -eq 1 ]] && return 0

  if [[ -n "${color}" ]]; then
    if [[ "$(rt_state_get "${domain}" runtime)" == "php" ]]; then color="blue"; fi
    if [[ "$(rt_state_get "${domain}" runtime)" != "static" ]]; then
      rt_network_create "dpsite-${ns}-${color}" "${domain}" || true
      rt_network_connect "dpsite-${ns}-${color}" "${NGINX_CID}" || true
    fi
  fi

  mapfile -t active < <(rt_py active-containers "${domain}" 2>/dev/null || true)
  if [[ "${db_on}" == "1" ]]; then
    for c in "${active[@]}"; do
      [[ -n "${c}" ]] && docker inspect "${c}" >/dev/null 2>&1 && rt_network_connect "${db_net}" "${c}" || true
    done
  elif docker network inspect "${db_net}" >/dev/null 2>&1; then
    rt_network_remove "${db_net}"
  fi

  mapfile -t on_api < <(docker ps -aq --filter "label=dpanel.site=${domain}" --filter "network=${API_NET}" 2>/dev/null || true)
  if [[ "${api_on}" == "1" ]]; then
    mapfile -t api_wanted < <(rt_py active-containers "${domain}" api 2>/dev/null || true)
    for c in "${api_wanted[@]}"; do
      [[ -n "${c}" ]] && docker inspect "${c}" >/dev/null 2>&1 && rt_network_connect "${API_NET}" "${c}" || true
    done
  else
    for c in "${on_api[@]}"; do
      rt_network_disconnect "${API_NET}" "${c}"
    done
  fi
}

if [[ -n "${ONLY_DOMAIN}" ]]; then
  ensure_site "${ONLY_DOMAIN}"
  exit $?
fi

rc=0
while IFS=$'\x1f' read -r domain _runtime _offline has_state; do
  [[ -n "${domain}" && "${has_state}" == "1" ]] || continue
  ensure_site "${domain}" || rc=1
done < <(rt_py sites 0)
exit "${rc}"
