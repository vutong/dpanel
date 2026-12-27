#!/usr/bin/env bash
# Cloudflare Tunnel (cloudflared) on the VPS host. Runs as root ON THE HOST — call it through
# host-tunnel.sh (panel container → chroot) or directly from install.sh / update.sh.
#
# Every tunnel is its own systemd unit dpanel-tunnel-<tunnel-uuid>.service running
#   cloudflared --no-autoupdate tunnel run
# with TUNNEL_TOKEN read from /etc/cloudflared/dpanel/<tunnel-uuid>.env (root, 0600), so several
# tunnels can run side by side (`cloudflared service install <token>` only allows one).
#
# Usage:
#   host-tunnel-host.sh install            install cloudflared if missing (apt repo, .deb fallback)
#   host-tunnel-host.sh status             JSON: installed, version, units, legacy service
#   host-tunnel-host.sh add <uuid>         token from $STACK_ROOT/data/panel/tunnel-tmp/<uuid>.token
#   host-tunnel-host.sh restart <uuid>
#   host-tunnel-host.sh remove <uuid>
#   host-tunnel-host.sh logs <uuid>
#   host-tunnel-host.sh set-catchall <uuid>  point the catch-all rule to nginx, with the Cloudflare API
#                                            token from tunnel-tmp/<uuid>.api (used once, not kept)
#   host-tunnel-host.sh check-catchall     warn about tunnels with another catch-all; plain text (update.sh)
#   host-tunnel-host.sh repair-units       bring units written by older versions up to date (update.sh)
set -euo pipefail

STACK_ROOT="${STACK_ROOT:-/opt/stack}"
ACTION="${1:-status}"
ID="${2:-}"
ETC_DIR="/etc/cloudflared/dpanel"
UNIT_PREFIX="dpanel-tunnel-"
TMP_DIR="${STACK_ROOT}/data/panel/tunnel-tmp"
CATCHALL_PY="${STACK_ROOT}/infra/scripts/lib/tunnel_catchall.py"
CATCHALL_TARGET="http://127.0.0.1:80"

json_str() { python3 -c 'import json,sys; print(json.dumps(sys.stdin.read()))'; }
fail() {
  local msg
  msg="$(printf '%s' "$*" | json_str)"
  echo "{\"ok\":false,\"error\":${msg}}"
  exit 1
}

valid_id() { [[ "$1" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]]; }
unit_name() { echo "${UNIT_PREFIX}$1.service"; }
cf_bin() { command -v cloudflared 2>/dev/null || true; }

install_cloudflared() {
  [[ -n "$(cf_bin)" ]] && return 0
  export DEBIAN_FRONTEND=noninteractive
  local apt=(apt-get -o DPkg::Lock::Timeout=180 -qq)
  mkdir -p --mode=0755 /usr/share/keyrings
  if curl -fsSL --max-time 30 https://pkg.cloudflare.com/cloudflare-public-v2.gpg \
      -o /usr/share/keyrings/cloudflare-public-v2.gpg; then
    echo 'deb [signed-by=/usr/share/keyrings/cloudflare-public-v2.gpg] https://pkg.cloudflare.com/cloudflared any main' \
      > /etc/apt/sources.list.d/cloudflared.list
    "${apt[@]}" update >/dev/null 2>&1 || true
    "${apt[@]}" install -y cloudflared >/dev/null 2>&1 || true
  fi
  if [[ -z "$(cf_bin)" ]]; then
    # Fallback: the release .deb from GitHub.
    local arch deb
    arch="$(dpkg --print-architecture 2>/dev/null || echo amd64)"
    deb="$(mktemp --suffix=.deb)"
    if curl -fsSL --max-time 120 -o "${deb}" \
        "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${arch}.deb"; then
      dpkg -i "${deb}" >/dev/null 2>&1 || "${apt[@]}" install -y -f >/dev/null 2>&1 || true
    fi
    rm -f "${deb}"
  fi
  [[ -n "$(cf_bin)" ]]
}

# systemd state, except that a unit still "activating" counts as active once the current run has
# registered a connection with Cloudflare (systemd only leaves activating on cloudflared's READY).
unit_state() {
  local unit state inv
  unit="$(unit_name "$1")"
  state="$(systemctl is-active "${unit}" 2>/dev/null || true)"
  if [[ "${state}" == activating && "$(systemctl show -p SubState --value "${unit}" 2>/dev/null || true)" == start ]]; then
    inv="$(systemctl show -p InvocationID --value "${unit}" 2>/dev/null || true)"
    # No grep -q: closing the pipe early would fail journalctl under pipefail.
    if [[ -n "${inv}" ]] && journalctl "_SYSTEMD_INVOCATION_ID=${inv}" --no-pager -o cat 2>/dev/null \
      | grep 'Registered tunnel connection' >/dev/null; then
      state=active
    fi
  fi
  echo "${state}"
}

journal_tail() {
  journalctl -u "$(unit_name "$1")" -n "${2:-40}" --no-pager -o cat 2>/dev/null || true
}

# Catch-all the running cloudflared received from Cloudflare (it logs every configuration).
# Empty = unknown (not connected yet, or the log line was rotated away).
catchall_service() {
  local inv
  inv="$(systemctl show -p InvocationID --value "$(unit_name "$1")" 2>/dev/null || true)"
  [[ -n "${inv}" ]] || return 0
  { journalctl "_SYSTEMD_INVOCATION_ID=${inv}" -r -n 1 -g 'Updated to new configuration' --no-pager -o cat 2>/dev/null || true; } \
    | python3 "${CATCHALL_PY}" from-log 2>/dev/null || true
}

status_json() {
  local bin ver legacy units=() f id state enabled catchall
  bin="$(cf_bin)"
  ver=""
  [[ -n "${bin}" ]] && ver="$("${bin}" --version 2>/dev/null | head -1 | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1 || true)"
  legacy="$(systemctl is-active cloudflared.service 2>/dev/null || true)"
  if [[ -d "${ETC_DIR}" ]]; then
    for f in "${ETC_DIR}"/*.env; do
      [[ -f "${f}" ]] || continue
      id="$(basename "${f}" .env)"
      valid_id "${id}" || continue
      state="$(unit_state "${id}")"
      enabled="$(systemctl is-enabled "$(unit_name "${id}")" 2>/dev/null || true)"
      catchall="$(catchall_service "${id}" | tr -d '\n' | json_str)"
      units+=("{\"id\":\"${id}\",\"state\":\"${state:-unknown}\",\"enabled\":$([[ "${enabled}" == enabled ]] && echo true || echo false),\"catchAll\":${catchall}}")
    done
  fi
  local joined=""
  if ((${#units[@]})); then joined="$(IFS=,; echo "${units[*]}")"; fi
  echo "{\"ok\":true,\"installed\":$([[ -n "${bin}" ]] && echo true || echo false),\"version\":\"${ver}\",\"legacyService\":\"${legacy:-inactive}\",\"units\":[${joined}]}"
}

# Wait until the tunnel is connected to Cloudflare (see unit_state).
wait_active() {
  local id="$1" i state
  for i in $(seq 1 20); do
    state="$(unit_state "${id}")"
    [[ "${state}" == active ]] && return 0
    [[ "${state}" == failed ]] && return 1
    sleep 1
  done
  return 1
}

do_add() {
  local id="$1" tokfile="${TMP_DIR}/$1.token" token bin unit
  [[ -f "${tokfile}" ]] || fail "Token file missing"
  token="$(tr -d '[:space:]' < "${tokfile}")"
  rm -f "${tokfile}"
  [[ "${token}" =~ ^[A-Za-z0-9+/=_-]{40,4096}$ ]] || fail "Invalid tunnel token"
  install_cloudflared || fail "Could not install cloudflared"
  bin="$(cf_bin)"
  unit="$(unit_name "${id}")"

  install -d -m 700 "${ETC_DIR}"
  (umask 077; printf 'TUNNEL_TOKEN=%s\n' "${token}" > "${ETC_DIR}/${id}.env")
  cat > "/etc/systemd/system/${unit}" <<EOF
[Unit]
Description=dpanel Cloudflare Tunnel ${id}
After=network-online.target
Wants=network-online.target

[Service]
Type=notify
EnvironmentFile=${ETC_DIR}/${id}.env
ExecStart=${bin} --no-autoupdate tunnel run
Restart=on-failure
RestartSec=5s
# No start limit: with UDP 7844 blocked, cloudflared needs over 30 s to fall back from QUIC to HTTP/2.
TimeoutStartSec=infinity

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable "${unit}" >/dev/null 2>&1 || true
  systemctl restart --no-block "${unit}"
  if wait_active "${id}"; then
    echo "{\"ok\":true,\"id\":\"${id}\",\"state\":\"active\"}"
  else
    local log
    log="$(journal_tail "${id}" 15 | json_str)"
    echo "{\"ok\":true,\"id\":\"${id}\",\"state\":\"$(unit_state "${id}")\",\"log\":${log}}"
  fi
}

do_remove() {
  local id="$1" unit
  unit="$(unit_name "${id}")"
  systemctl disable --now "${unit}" >/dev/null 2>&1 || true
  rm -f "/etc/systemd/system/${unit}" "${ETC_DIR}/${id}.env"
  systemctl daemon-reload
  systemctl reset-failed "${unit}" >/dev/null 2>&1 || true
  echo "{\"ok\":true,\"id\":\"${id}\"}"
}

do_restart() {
  local id="$1"
  [[ -f "${ETC_DIR}/${id}.env" ]] || fail "Tunnel is not installed on this server"
  systemctl restart --no-block "$(unit_name "${id}")"
  wait_active "${id}" || true
  echo "{\"ok\":true,\"id\":\"${id}\",\"state\":\"$(unit_state "${id}")\"}"
}

# The API token is only needed for this call: it is deleted right after, whatever the result.
do_set_catchall() {
  local id="$1" tokfile="${TMP_DIR}/$1.api" out rc=0 i
  [[ -f "${tokfile}" ]] || fail "Token file missing"
  out="$(python3 "${CATCHALL_PY}" ensure "${id}" "${ETC_DIR}/${id}.env" "${tokfile}")" || rc=$?
  rm -f "${tokfile}"
  [[ "${out}" == "{"* ]] || fail "Could not set the catch-all rule"
  if [[ "${rc}" -ne 0 ]]; then
    echo "${out}"
    exit 1
  fi
  # Cloudflare pushes the change to cloudflared within seconds: wait so the panel shows it.
  if [[ "$(unit_state "${id}")" == active ]]; then
    for i in $(seq 1 8); do
      [[ "$(catchall_service "${id}")" == "${CATCHALL_TARGET}" ]] && break
      sleep 1
    done
  fi
  echo "${out}"
}

# One plain line per tunnel whose catch-all does not go to nginx.
do_check_catchall() {
  local f id service
  for f in "${ETC_DIR}"/*.env; do
    [[ -f "${f}" ]] || continue
    id="$(basename "${f}" .env)"
    valid_id "${id}" || continue
    service="$(catchall_service "${id}")"
    if [[ -n "${service}" && "${service}" != "${CATCHALL_TARGET}" ]]; then
      echo "Warning: tunnel ${id}: catch-all rule is ${service}, not ${CATCHALL_TARGET}. Fix it with Set Rule in Settings → Tunnels."
    fi
  done
}

# Units from older versions had TimeoutStartSec=30: systemd killed cloudflared before the HTTP/2
# fallback, so it stayed in "Connecting" forever. Running tunnels are not restarted.
do_repair_units() {
  local f changed=0
  # An earlier version kept the Cloudflare API token here; it is no longer stored.
  rm -f "${ETC_DIR}"/*.api "${ETC_DIR}"/*.api.new
  for f in /etc/systemd/system/"${UNIT_PREFIX}"*.service; do
    [[ -f "${f}" ]] && grep -q '^TimeoutStartSec=30$' "${f}" || continue
    sed -i 's/^TimeoutStartSec=30$/TimeoutStartSec=infinity/' "${f}"
    changed=1
  done
  if [[ "${changed}" -eq 1 ]]; then systemctl daemon-reload; fi
  echo '{"ok":true}'
}

case "${ACTION}" in
  install)
    install_cloudflared || fail "Could not install cloudflared"
    status_json
    ;;
  status) status_json ;;
  repair-units) do_repair_units ;;
  check-catchall) do_check_catchall ;;
  add|remove|restart|logs|set-catchall)
    valid_id "${ID}" || fail "Invalid tunnel id"
    case "${ACTION}" in
      add) do_add "${ID}" ;;
      remove) do_remove "${ID}" ;;
      restart) do_restart "${ID}" ;;
      set-catchall) do_set_catchall "${ID}" ;;
      logs) echo "{\"ok\":true,\"log\":$(journal_tail "${ID}" 200 | json_str)}" ;;
    esac
    ;;
  *) fail "Unknown action" ;;
esac
