#!/usr/bin/env bash
# dpanel command-line helper (symlinked to /usr/local/bin/dpanel after install).
set -euo pipefail

STACK_ROOT="${STACK_ROOT:-/opt/stack}"
CMD="${1:-help}"

cd "${STACK_ROOT}" 2>/dev/null || { echo "[dpanel] Stack not found at ${STACK_ROOT}" >&2; exit 1; }

# shellcheck source=_helpers.sh
source "${STACK_ROOT}/infra/scripts/_helpers.sh" 2>/dev/null || true

show_help() {
  local ver="unknown"
  if [[ -f "${STACK_ROOT}/data/panel/version.json" ]]; then
    ver="$(python3 -c "import json; print(json.load(open('${STACK_ROOT}/data/panel/version.json')).get('version',''))" 2>/dev/null || true)"
  fi
  if [[ -z "${ver}" || "${ver}" == "unknown" ]]; then
    ver="$(grep -E '^DPANEL_VERSION=' "${STACK_ROOT}/.env" 2>/dev/null | cut -d= -f2- || echo unknown)"
  fi

  cat <<EOF
dpanel — Docker hosting control panel CLI
Stack: ${STACK_ROOT}   Version: ${ver}

Usage: dpanel <command> [options]

System
  help, -h, --help           Show this help
  version                    Installed version (JSON)
  status                     Docker Compose service status
  health [--fix]             Full stack health (services, nginx, DB, ports)
  credentials, cred          Install summary (CREDENTIALS.txt)
  install-continue           Resume failed install (build panel + docker + nginx)

Update
  update [--check] [--no-build] [--no-health-fix] [--no-nginx-reload]
                             One command: sync, rebuild, health --fix, nginx-reload (sudo)
  update-check               Compare installed vs latest version (sudo)
  update-panel               Rebuild panel UI only — no git pull (sudo)
  snapshots                  List update snapshots: id, date, version, size (sudo)
  rollback [id]              Restore a snapshot; no id = the newest one (sudo)
                             (automatic when an update fails)
  deploy                     docker compose build && up -d

Services
  logs [service] [lines]     Follow logs (default: dpanel, 100 lines)
  restart [service]        Restart one or all services

Websites
  site-remove <domain> [--soft|--purge]
                             Soft-delete (default, 24h) or purge immediately
  site-restore <domain>      Restore a soft-deleted site within 24h
  site-suspend <domain>      Suspend site (offline, no CPU/RAM)
  site-unsuspend <domain>    Bring a suspended site back online
  site-releases <domain>     List releases (id, status, commit / tag)
  site-deploy <domain> <release>
                             Re-run a release that already has a plan (sudo)
  site-rollback <domain> <release>
                             Switch back to an older release (sudo)
  (A new deploy with a changed dpanel.yml starts from the panel: Deploy.)

Security
  setpass <password>         Change panel login password

Examples
  dpanel status
  dpanel update-check
  sudo dpanel update
  dpanel setpass 'NewSecurePass'
  sudo dpanel snapshots
  sudo dpanel rollback 20261220-031500
  dpanel logs nginx 200

Logs: /var/log/dpanel-install.log  /var/log/dpanel-update.log
EOF
}

ensure_update_script() {
  if [[ -f "${STACK_ROOT}/infra/scripts/update.sh" ]]; then
    return 0
  fi
  echo "[dpanel] Fetching update.sh..." >&2
  install -d "${STACK_ROOT}/infra/scripts"
  curl -fsSL "${DPANEL_RAW_URL:-https://raw.githubusercontent.com/vutong/dpanel/main}/infra/scripts/update.sh" \
    -o "${STACK_ROOT}/infra/scripts/update.sh"
  chmod +x "${STACK_ROOT}/infra/scripts/update.sh"
}

require_root() {
  [[ "${EUID:-0}" -eq 0 ]] || {
    echo "[dpanel] ERROR: This command must run as root — use: sudo dpanel ${1:-update}" >&2
    exit 1
  }
}

case "${CMD}" in
  help|-h|--help)
    show_help
    ;;
  status)
    stack_compose ps
    ;;
  logs)
    stack_compose logs -f "${2:-dpanel}" --tail "${3:-100}"
    ;;
  restart)
    stack_compose restart "${2:-}"
    ;;
  nginx-reload|fix-nginx)
    exec bash "${STACK_ROOT}/infra/scripts/nginx-reload.sh"
    ;;
  update)
    require_root update
    ensure_update_script
    exec bash "${STACK_ROOT}/infra/scripts/update.sh" "${@:2}"
    ;;
  snapshots|update-snapshots)
    require_root snapshots
    # Plain shell only: must work when the panel or Docker is down.
    backups="${STACK_ROOT}/data/update-backups"
    found=0
    for d in $(find "${backups}" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*-[0-9]*' 2>/dev/null | sort -r); do
      [[ -f "${d}/.complete" ]] || continue
      id="$(basename "${d}")"
      [[ "${found}" -eq 1 ]] || printf '%-17s %-21s %-12s %s\n' ID 'DATE (UTC)' VERSION SIZE
      found=1
      ver="$(sed -n 's/^SNAP_VERSION=//p' "${d}/meta.env" 2>/dev/null | head -1)" || true
      size="$(du -sh "${d}" 2>/dev/null | cut -f1)" || true
      printf '%-17s %-21s %-12s %s\n' "${id}" \
        "${id:0:4}-${id:4:2}-${id:6:2} ${id:9:2}:${id:11:2}:${id:13:2}" "${ver:-unknown}" "${size:-?}"
    done
    if [[ "${found}" -eq 0 ]]; then
      echo "No update snapshots in ${backups}"
      exit 0
    fi
    echo
    echo "Restore one: sudo dpanel rollback <id>"
    ;;
  rollback)
    require_root rollback
    backups="${STACK_ROOT}/data/update-backups"
    if [[ -n "${2:-}" ]]; then
      [[ "${2}" =~ ^[0-9]{8}-[0-9]{6}$ ]] || { echo "[dpanel] Snapshot id looks like 20261220-031500" >&2; exit 1; }
      snap="${backups}/${2}"
    else
      snap=""
      for d in $(find "${backups}" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*-[0-9]*' 2>/dev/null | sort -r); do
        if [[ -f "${d}/.complete" ]]; then snap="${d}"; break; fi
      done
    fi
    if [[ -z "${snap}" || ! -f "${snap}/.complete" ]]; then
      echo "[dpanel] No update snapshot found in ${backups}" >&2
      echo "[dpanel] List them: sudo dpanel snapshots" >&2
      exit 1
    fi
    echo "[dpanel] Restoring the stack from snapshot $(basename "${snap}")…" >&2
    # Keeps sites / keys / secrets created after the snapshot. The installed script is used when
    # present: the copy in an older snapshot may not know DPANEL_ROLLBACK_KEEP_SITES.
    export DPANEL_ROLLBACK_KEEP_SITES=1
    if [[ -f "${STACK_ROOT}/infra/scripts/rollback.sh" ]]; then
      exec bash "${STACK_ROOT}/infra/scripts/rollback.sh" "${snap}"
    fi
    exec bash "${snap}/rollback.sh" "${snap}"
    ;;
  update-check|update-check-only)
    require_root update-check
    ensure_update_script
    exec bash "${STACK_ROOT}/infra/scripts/update.sh" --check
    ;;
  update-panel)
    require_root update-panel
    exec bash "${STACK_ROOT}/infra/scripts/update-panel.sh"
    ;;
  deploy)
    exec bash "${STACK_ROOT}/infra/scripts/deploy.sh"
    ;;
  credentials|cred)
    if [[ -f "${STACK_ROOT}/CREDENTIALS.txt" ]]; then
      cat "${STACK_ROOT}/CREDENTIALS.txt"
    else
      echo "No CREDENTIALS.txt — see ${STACK_ROOT}/.env"
    fi
    ;;
  install-continue)
    exec bash "${STACK_ROOT}/infra/scripts/install-continue.sh"
    ;;
  health|doctor)
    hc="${STACK_ROOT}/infra/scripts/health-check.sh"
    if [[ ! -f "${hc}" ]]; then
      curl -fsSL "${DPANEL_RAW_URL:-https://raw.githubusercontent.com/vutong/dpanel/main}/infra/scripts/health-check.sh" \
        -o "${hc}"
      chmod +x "${hc}"
    fi
    exec bash "${hc}" "${@:2}"
    ;;
  site-remove|site-delete)
    exec bash "${STACK_ROOT}/infra/scripts/site-delete.sh" "${@:2}"
    ;;
  site-restore)
    exec bash "${STACK_ROOT}/infra/scripts/site-restore.sh" "${@:2}"
    ;;
  site-suspend)
    exec bash "${STACK_ROOT}/infra/scripts/site-suspend.sh" "${@:2}"
    ;;
  site-unsuspend)
    exec bash "${STACK_ROOT}/infra/scripts/site-unsuspend.sh" "${@:2}"
    ;;
  site-releases)
    [[ -n "${2:-}" ]] || { echo "Usage: dpanel site-releases <domain>" >&2; exit 1; }
    python3 - "${STACK_ROOT}" "${2}" <<'PY'
import json, os, re, sys
root, domain = sys.argv[1], sys.argv[2]
slug = re.sub(r"[^a-zA-Z0-9-]", "", domain.replace(".", "-"))
try:
    st = json.load(open(os.path.join(root, "data", "panel", "site-runtime", slug + ".json")))
except Exception:
    sys.exit("No runtime state for %s" % domain)
print("runtime %s, active %s (%s)" % (st.get("runtime"), st.get("activeRelease") or "-", st.get("activeColor") or "-"))
for r in sorted(st.get("releases", []), key=lambda r: r.get("createdAt", ""), reverse=True):
    print("%-26s %-9s %s" % (r.get("id"), r.get("status"), r.get("tag") or (r.get("commit") or "")[:12]))
PY
    ;;
  site-deploy)
    require_root site-deploy
    STACK_ROOT="${STACK_ROOT}" bash "${STACK_ROOT}/infra/scripts/site-deploy.sh" "${@:2}"       | tee -a "${STACK_ROOT}/logs/node/site-deploy-$(echo "${2:-x}" | tr '.' '-' | tr -cd 'a-zA-Z0-9-').log"
    ;;
  site-rollback)
    require_root site-rollback
    STACK_ROOT="${STACK_ROOT}" bash "${STACK_ROOT}/infra/scripts/site-rollback.sh" "${@:2}"       | tee -a "${STACK_ROOT}/logs/node/site-rollback-$(echo "${2:-x}" | tr '.' '-' | tr -cd 'a-zA-Z0-9-').log"
    ;;
  setpass)
    exec bash "${STACK_ROOT}/infra/scripts/setpass.sh" "${2:-}"
    ;;
  version)
    if [[ -f "${STACK_ROOT}/data/panel/version.json" ]]; then
      cat "${STACK_ROOT}/data/panel/version.json"
    elif grep -E '^DPANEL_VERSION=' "${STACK_ROOT}/.env" 2>/dev/null; then
      grep -E '^DPANEL_VERSION=' "${STACK_ROOT}/.env"
    else
      echo '{"version":"unknown"}'
      echo "Run: sudo dpanel update" >&2
    fi
    ;;
  *)
    echo "[dpanel] Unknown command: ${CMD}" >&2
    echo "Run: dpanel help" >&2
    exit 1
    ;;
esac
