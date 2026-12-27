#!/usr/bin/env bash
# Pull latest dpanel from GitHub, sync stack (keep data/sites/.env), rebuild, restart.
#
#   dpanel update              Full update (includes nginx-reload + health --fix)
#   dpanel update --check      Compare local vs remote version only
#   dpanel update --no-build   Sync infra/compose only, skip Nuxt rebuild
#
# Stages (each runs the newest script it can):
#   1. fetch  — the installed update.sh clones the repo, then runs the DOWNLOADED update.sh
#   2. sync   — downloaded script: snapshot for rollback, rsync into the stack, run phase 3
#   3. apply  — stack's (new) update.sh: rebuild, docker up, health, nginx, panel check
# From the snapshot on, any failure (or a panel that does not answer through nginx at the end)
# restores the previous version with update-rollback.sh — see that file for what is saved.
set -euo pipefail

STACK_ROOT="${STACK_ROOT:-/opt/stack}"
INSTALL_LOG="${INSTALL_LOG:-/var/log/dpanel-update.log}"
DPANEL_REPO="${DPANEL_REPO:-https://github.com/vutong/dpanel.git}"
DPANEL_BRANCH="${DPANEL_BRANCH:-main}"
RAW_REPO_BASE="${DPANEL_RAW_BASE:-https://raw.githubusercontent.com/vutong/dpanel}"
BACKUP_ROOT="${STACK_ROOT}/data/update-backups"
KEEP_BACKUPS=1

CHECK_ONLY=0
SKIP_BUILD=0
SKIP_HEALTH_FIX=0
SKIP_NGINX_RELOAD=0
NO_ROLLBACK="${DPANEL_UPDATE_NO_ROLLBACK:-0}"
# Passed on to the next stage (the parsing loop below consumes "$@").
ORIG_ARGS=("$@")

while [[ $# -gt 0 ]]; do
  case "$1" in
    --check) CHECK_ONLY=1; shift ;;
    --no-build) SKIP_BUILD=1; shift ;;
    --no-health-fix) SKIP_HEALTH_FIX=1; shift ;;
    --no-nginx-reload) SKIP_NGINX_RELOAD=1; shift ;;
    --no-rollback) NO_ROLLBACK=1; shift ;;
    -h|--help)
      cat <<'EOF'
Usage: dpanel update [--check] [--no-build] [--no-health-fix] [--no-nginx-reload] [--no-rollback]

  Full update: sync → rebuild → docker up → health --fix → nginx-reload (once) → panel check
  On failure the previous version is restored automatically (snapshot in data/update-backups/).

  --check            Show installed vs latest version (no changes)
  --no-build         Sync files and containers only; skip Nuxt rebuild
  --no-health-fix    Skip automatic health --fix at end of update
  --no-nginx-reload  Skip nginx-reload (not recommended)
  --no-rollback      Keep the half-updated state on failure (debugging)

  Manual restore of the last snapshot: sudo dpanel update-rollback
EOF
      exit 0
      ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

log() {
  local line="[dpanel] $(date '+%Y-%m-%d %H:%M:%S') $*"
  # File + stderr once each (avoid tee — outer redirects would duplicate lines).
  printf '%s\n' "$line" >> "${INSTALL_LOG}" 2>/dev/null || true
  printf '%s\n' "$line" >&2 2>/dev/null || true
}

die() {
  log "ERROR: $*"
  exit 1
}

# ——— rollback ———
ROLLBACK_ARMED=0
SNAPSHOT_DIR="${DPANEL_UPDATE_SNAPSHOT:-}"
CLONE_TMP=""

# EXIT trap of stages 2–3: remove the download; on failure restore the snapshot.
# Exit codes: 3 = failed and rolled back, 4 = failed and rollback failed too.
on_update_exit() {
  local rc=$?
  trap - EXIT
  [[ -n "${CLONE_TMP}" ]] && rm -rf "${CLONE_TMP}"
  if [[ "${rc}" -ne 0 && "${ROLLBACK_ARMED}" -eq 1 ]]; then
    log "Update failed (exit ${rc}) — restoring the previous version…"
    if INSTALL_LOG="${INSTALL_LOG}" bash "${SNAPSHOT_DIR}/rollback.sh" "${SNAPSHOT_DIR}"; then
      log "Rolled back. The update did not apply; see ${INSTALL_LOG} for the cause."
      exit 3
    fi
    log "ERROR: rollback did not finish — see ${INSTALL_LOG}; retry: sudo dpanel update-rollback"
    exit 4
  fi
  exit "${rc}"
}
# Ctrl-C / SSH drop / kill: treat as a failure so the EXIT trap rolls back.
on_update_signal() {
  log "Interrupted by signal"
  exit 130
}

# Stage 2, before anything in the stack changes. Small files are copied; the built panel is
# hardlinked (update-panel.sh deletes and re-creates it, never edits files in place).
take_snapshot() {
  local src="$1" id snap project panel_app cid svc name img
  id="$(date -u '+%Y%m%d-%H%M%S')"
  snap="${BACKUP_ROOT}/${id}"
  project="${COMPOSE_PROJECT_NAME:-dpanel}"
  panel_app="${STACK_ROOT}/apps/${PANEL_DOMAIN}"
  mkdir -p "${BACKUP_ROOT}"
  chmod 700 "${BACKUP_ROOT}"
  rm -rf "${snap}"
  SNAP_PARTIAL="${snap}"
  mkdir -p "${snap}/data" || return 1
  log "Snapshot for rollback: ${snap#"${STACK_ROOT}"/}"

  rsync -a \
    --exclude '.git' --exclude 'node_modules' --exclude '.output' --exclude '.nuxt' \
    --exclude '.env' --exclude 'data/' --exclude 'apps/' --exclude 'logs/' \
    --exclude 'compose.d/' --exclude 'CREDENTIALS.txt' \
    "${STACK_ROOT}/" "${snap}/code/" || return 1
  cp -a "${STACK_ROOT}/.env" "${snap}/.env" || return 1
  [[ -f "${STACK_ROOT}/CREDENTIALS.txt" ]] && { cp -a "${STACK_ROOT}/CREDENTIALS.txt" "${snap}/" || return 1; }
  [[ -d "${STACK_ROOT}/compose.d" ]] && { cp -a "${STACK_ROOT}/compose.d" "${snap}/compose.d" || return 1; }
  if [[ -d "${panel_app}" ]]; then
    # Hardlinks need one filesystem; otherwise a real copy.
    cp -al "${panel_app}" "${snap}/panel-app" 2>/dev/null \
      || { rm -rf "${snap}/panel-app"; cp -a "${panel_app}" "${snap}/panel-app"; } || return 1
  fi
  for f in api-keys.json version.json; do
    [[ -f "${STACK_ROOT}/data/panel/${f}" ]] && { cp -a "${STACK_ROOT}/data/panel/${f}" "${snap}/data/" || return 1; }
  done
  [[ -d "${STACK_ROOT}/data/panel/site-env" ]] && { cp -a "${STACK_ROOT}/data/panel/site-env" "${snap}/data/site-env" || return 1; }

  # Images of the running stack; the tag keeps them from being pruned.
  : > "${snap}/images.txt"
  while read -r cid; do
    [[ -n "${cid}" ]] || continue
    read -r svc name img < <(docker inspect -f '{{index .Config.Labels "com.docker.compose.service"}} {{.Config.Image}} {{.Image}}' "${cid}" 2>/dev/null) || continue
    [[ -n "${svc}" && -n "${name}" && -n "${img}" ]] || continue
    echo "${svc} ${name} ${img}" >> "${snap}/images.txt"
    docker tag "${img}" "dpanel-rollback/${svc}:${id}" >/dev/null 2>&1 || true
  done < <(docker ps -a -q --filter "label=com.docker.compose.project=${project}" 2>/dev/null)

  cp -a "${src}/infra/scripts/update-rollback.sh" "${snap}/rollback.sh" || return 1
  {
    printf 'SNAP_STACK_ROOT=%q\n' "${STACK_ROOT}"
    printf 'SNAP_PROJECT=%q\n' "${project}"
    printf 'SNAP_PANEL_DOMAIN=%q\n' "${PANEL_DOMAIN}"
    printf 'SNAP_VERSION=%q\n' "${LOCAL_VER:-unknown}"
    printf 'SNAP_CREATED=%q\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
  } > "${snap}/meta.env"
  touch "${snap}/.complete"
  SNAPSHOT_DIR="${snap}"
}

# Remove one snapshot folder and the image tags that kept its images alive.
drop_snapshot() {
  local id="$1"
  [[ "${id}" =~ ^[0-9]{8}-[0-9]{6}$ ]] || return 0
  rm -rf "${BACKUP_ROOT:?}/${id}"
  docker images --format '{{.Repository}}:{{.Tag}}' 2>/dev/null | grep -E "^dpanel-rollback/[^:]+:${id}\$" \
    | xargs -r docker rmi >/dev/null 2>&1 || true
}

# Keep the newest KEEP_BACKUPS complete snapshots; incomplete ones (failed snapshot) never count.
prune_snapshots() {
  local d kept=0
  [[ -d "${BACKUP_ROOT}" ]] || return 0
  while read -r d; do
    [[ "${d}" =~ ^[0-9]{8}-[0-9]{6}$ ]] || continue
    if [[ -f "${BACKUP_ROOT}/${d}/.complete" && "${kept}" -lt "${KEEP_BACKUPS}" ]]; then
      kept=$((kept + 1))
      continue
    fi
    drop_snapshot "${d}"
  done < <(find "${BACKUP_ROOT}" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort -r)
}

# Panel answers through nginx with its own Host header (the failure the update must catch).
verify_panel() {
  local i out
  wait_for_dpanel_ready 120 >> "${INSTALL_LOG}" 2>&1 || return 1
  for i in $(seq 1 30); do
    out="$(curl -fsS --max-time 5 -H "Host: ${PANEL_DOMAIN}" http://127.0.0.1/api/ping 2>/dev/null || true)"
    if printf '%s' "${out}" | grep -qE '"ok"[[:space:]]*:[[:space:]]*true'; then
      return 0
    fi
    sleep 2
  done
  return 1
}

[[ "${EUID:-0}" -eq 0 ]] || die "Run as root: sudo dpanel update"

[[ -d "${STACK_ROOT}" && -f "${STACK_ROOT}/.env" ]] || die "Stack not found at ${STACK_ROOT}"

# shellcheck source=/dev/null
source "${STACK_ROOT}/.env"

PANEL_DOMAIN="${PANEL_DOMAIN:?PANEL_DOMAIN not set in .env}"
DPANEL_REPO="${DPANEL_REPO:-https://github.com/vutong/dpanel.git}"
DPANEL_BRANCH="${DPANEL_BRANCH:-main}"

# Sites created before the runtime model (no data/panel/site-runtime/<slug>.json) cannot be
# migrated (D6). Stop before any other step; the user deletes them first, then updates.
check_legacy_sites() {
  local list
  [[ -f "${STACK_ROOT}/data/panel/sites.json" ]] || return 0
  command -v python3 >/dev/null 2>&1 || return 0
  list="$(python3 - "${STACK_ROOT}" <<'PY'
import json, os, re, sys
root = sys.argv[1]
try:
    sites = json.load(open(os.path.join(root, "data", "panel", "sites.json")))
except Exception:
    sites = []
for s in sites if isinstance(sites, list) else []:
    d = str(s.get("domain") or "").strip()
    if not d:
        continue
    slug = re.sub(r"[^a-zA-Z0-9-]", "", d.replace(".", "-"))
    if not os.path.isfile(os.path.join(root, "data", "panel", "site-runtime", slug + ".json")):
        print("  - %s (%s)" % (d, s.get("runtime") or "?"))
PY
)"
  [[ -n "${list}" ]] || return 0
  log "ERROR: these websites were created by an older dpanel and cannot be migrated:"
  printf '%s\n' "${list}" | while IFS= read -r line; do log "${line}"; done
  log "Delete them in the panel (Websites → Delete forever) or with: sudo bash ${STACK_ROOT}/infra/scripts/site-delete.sh <domain> --purge"
  log "Back up their files and databases first. Then run: sudo dpanel update"
  exit 1
}

read_local_version() {
  if [[ -f "${STACK_ROOT}/data/panel/version.json" ]]; then
    python3 -c "import json; print(json.load(open('${STACK_ROOT}/data/panel/version.json')).get('version',''))" 2>/dev/null || true
  fi
  grep -E '^DPANEL_VERSION=' "${STACK_ROOT}/.env" 2>/dev/null | cut -d= -f2- || true
}

read_remote_version() {
  local url="${RAW_REPO_BASE}/${DPANEL_BRANCH}/install.sh"
  curl -fsSL --max-time 30 "${url}" 2>/dev/null \
    | grep -E '^INSTALLER_VERSION=' \
    | head -1 \
    | sed 's/^INSTALLER_VERSION="\(.*\)"$/\1/' \
    || true
}

set_env_version() {
  local ver="$1"
  if grep -q '^DPANEL_VERSION=' "${STACK_ROOT}/.env"; then
    sed -i "s/^DPANEL_VERSION=.*/DPANEL_VERSION=${ver}/" "${STACK_ROOT}/.env"
  else
    echo "DPANEL_VERSION=${ver}" >> "${STACK_ROOT}/.env"
  fi
  mkdir -p "${STACK_ROOT}/data/panel"
  python3 - "${STACK_ROOT}/data/panel/version.json" "${ver}" <<'PY'
import json
import sys
from datetime import datetime, timezone

path, ver = sys.argv[1], sys.argv[2]
data = {"version": ver, "updated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
try:
    with open(path, encoding="utf-8") as f:
        old = json.load(f)
    data["previous_version"] = old.get("version")
except (FileNotFoundError, json.JSONDecodeError):
    pass
with open(path, "w", encoding="utf-8") as f:
    json.dump(data, f)
PY
}

LOCAL_VER="$(read_local_version | head -1 | tr -d '[:space:]')"
REMOTE_VER="$(read_remote_version | tr -d '[:space:]')"

if [[ -z "${LOCAL_VER}" ]]; then
  LOCAL_VER="$(grep -E '^INSTALLER_VERSION=' "${STACK_ROOT}/.env" 2>/dev/null | cut -d= -f2- || echo unknown)"
fi

if [[ "${CHECK_ONLY}" -eq 1 ]]; then
  echo "Installed: ${LOCAL_VER:-unknown}"
  echo "Latest:    ${REMOTE_VER:-unknown (network or branch ${DPANEL_BRANCH})}"
  if [[ -n "${REMOTE_VER}" && -n "${LOCAL_VER}" && "${LOCAL_VER}" == "${REMOTE_VER}" ]]; then
    echo "Status:    up to date"
    exit 0
  fi
  if [[ -n "${REMOTE_VER}" && -n "${LOCAL_VER}" ]]; then
    echo "Status:    update available — run: dpanel update"
    exit 2
  fi
  exit 0
fi

FIRST_STAGE=0
[[ "${DPANEL_UPDATE_REEXEC:-}" != 1 && -z "${DPANEL_UPDATE_SRC:-}" ]] && FIRST_STAGE=1

if [[ -n "${REMOTE_VER}" && -n "${LOCAL_VER}" && "${LOCAL_VER}" == "${REMOTE_VER}" ]]; then
  [[ "${FIRST_STAGE}" -eq 1 ]] && log "Already at version ${LOCAL_VER}"
  if [[ "${SKIP_BUILD}" -eq 1 ]]; then
    exit 0
  fi
  [[ "${FIRST_STAGE}" -eq 1 ]] && log "Continuing (rebuild/restart requested)"
fi

check_legacy_sites

# Stage 1 (installed script): download, then hand over to the downloaded update.sh so the
# snapshot / rollback logic is always the newest one.
if [[ "${FIRST_STAGE}" -eq 1 ]]; then
  log "Update start — local ${LOCAL_VER:-?} → remote ${REMOTE_VER:-?}"
  log "Repo: ${DPANEL_REPO} (${DPANEL_BRANCH})"
  log "Log: ${INSTALL_LOG}"

  CLONE_TMP="$(mktemp -d)"
  trap 'rm -rf "${CLONE_TMP}"' EXIT

  export GIT_TERMINAL_PROMPT=0
  export GIT_HTTP_LOW_SPEED_LIMIT="${GIT_HTTP_LOW_SPEED_LIMIT:-1000}"
  export GIT_HTTP_LOW_SPEED_TIME="${GIT_HTTP_LOW_SPEED_TIME:-60}"
  log "Downloading source..."
  git clone --depth 1 --branch "${DPANEL_BRANCH}" "${DPANEL_REPO}" "${CLONE_TMP}" >> "${INSTALL_LOG}" 2>&1 \
    || die "git clone failed — check ${INSTALL_LOG}"
  [[ -f "${CLONE_TMP}/infra/scripts/update.sh" && -f "${CLONE_TMP}/install.sh" ]] \
    || die "Downloaded source has no infra/scripts/update.sh"

  trap - EXIT
  export DPANEL_UPDATE_SRC="${CLONE_TMP}"
  exec bash "${CLONE_TMP}/infra/scripts/update.sh" "${ORIG_ARGS[@]}"
fi

# Stage 2 (downloaded script): snapshot, rsync into the stack, then stage 3 from the stack.
if [[ "${DPANEL_UPDATE_REEXEC:-}" != 1 ]]; then
  CLONE_TMP="${DPANEL_UPDATE_SRC}"
  [[ -d "${CLONE_TMP}" && -f "${CLONE_TMP}/install.sh" ]] || die "Invalid DPANEL_UPDATE_SRC"
  trap on_update_exit EXIT
  trap on_update_signal INT TERM HUP

  if [[ "${NO_ROLLBACK}" == "1" ]]; then
    log "WARNING: --no-rollback — a failed update stays half-applied"
  else
    if ! take_snapshot "${CLONE_TMP}"; then
      [[ -n "${SNAP_PARTIAL:-}" ]] && drop_snapshot "$(basename "${SNAP_PARTIAL}")"
      die "Could not create the rollback snapshot (disk full?) — nothing was changed"
    fi
    ROLLBACK_ARMED=1
  fi

  systemctl stop unattended-upgrades.service unattended-upgrades.timer 2>/dev/null || true

  log "Syncing stack (keeping .env, data/, apps/, logs/, compose.d/)..."
  rsync -a \
    --exclude '.git' \
    --exclude 'node_modules' \
    --exclude '.output' \
    --exclude '.nuxt' \
    --exclude '.env' \
    --exclude 'data/' \
    --exclude 'apps/' \
    --exclude 'logs/' \
    --exclude 'compose.d/' \
    --exclude 'CREDENTIALS.txt' \
    "${CLONE_TMP}/" "${STACK_ROOT}/"
  # Source folders mirror the repository exactly (removed files must not stay behind).
  rsync -a --delete --exclude 'node_modules' --exclude '.output' --exclude '.nuxt'     "${CLONE_TMP}/panel/" "${STACK_ROOT}/panel/"
  rsync -a --delete "${CLONE_TMP}/infra/scripts/" "${STACK_ROOT}/infra/scripts/"
  rsync -a --delete "${CLONE_TMP}/infra/docker/" "${STACK_ROOT}/infra/docker/"

  chmod +x "${STACK_ROOT}/infra/scripts/"*.sh
  # See build-panel.sh — leftover flat page hides /websites/:domain/files.
  rm -f "${STACK_ROOT}/panel/pages/websites/[domain].vue"
  ln -sf "${STACK_ROOT}/infra/scripts/dpanel-cli.sh" /usr/local/bin/dpanel

  mkdir -p "${STACK_ROOT}/data/panel" "${STACK_ROOT}/infra/nginx/conf.d" "${STACK_ROOT}/compose.d"
  [[ -f "${STACK_ROOT}/data/panel/sites.json" ]] || echo '[]' > "${STACK_ROOT}/data/panel/sites.json"

  if grep -q '^DPANEL_REPO=' "${STACK_ROOT}/.env"; then
    sed -i "s|^DPANEL_REPO=.*|DPANEL_REPO=${DPANEL_REPO}|" "${STACK_ROOT}/.env"
  else
    echo "DPANEL_REPO=${DPANEL_REPO}" >> "${STACK_ROOT}/.env"
  fi
  if grep -q '^DPANEL_BRANCH=' "${STACK_ROOT}/.env"; then
    sed -i "s/^DPANEL_BRANCH=.*/DPANEL_BRANCH=${DPANEL_BRANCH}/" "${STACK_ROOT}/.env"
  else
    echo "DPANEL_BRANCH=${DPANEL_BRANCH}" >> "${STACK_ROOT}/.env"
  fi

  trap - EXIT INT TERM HUP
  rm -rf "${CLONE_TMP}"
  CLONE_TMP=""
  export DPANEL_UPDATE_REEXEC=1
  unset DPANEL_UPDATE_SRC
  export DPANEL_UPDATE_SNAPSHOT="${SNAPSHOT_DIR}"
  exec bash "${STACK_ROOT}/infra/scripts/update.sh" "${ORIG_ARGS[@]}"
fi

# Stage 3 (stack's new update.sh). Rollback stays armed until the panel answers at the end.
trap on_update_exit EXIT
trap on_update_signal INT TERM HUP
if [[ "${NO_ROLLBACK}" != "1" && -n "${SNAPSHOT_DIR}" && -f "${SNAPSHOT_DIR}/.complete" && -f "${SNAPSHOT_DIR}/rollback.sh" ]]; then
  ROLLBACK_ARMED=1
elif [[ "${NO_ROLLBACK}" != "1" ]]; then
  log "WARNING: no rollback snapshot (the installed update.sh predates rollback) — next updates will have one"
fi

NEW_VER="$(grep -E '^INSTALLER_VERSION=' "${STACK_ROOT}/install.sh" | head -1 | sed 's/^INSTALLER_VERSION="\(.*\)"$/\1/' || echo "${REMOTE_VER}")"

# shellcheck source=_helpers.sh
source "${STACK_ROOT}/infra/scripts/_helpers.sh"
ensure_python3 >> "${INSTALL_LOG}" 2>&1 || log "Warning: python3 not available — some scripts may fail"

# MariaDB: only root — no default dpanel database/user (panel uses JSON files).
if [[ -f "${STACK_ROOT}/.env" ]]; then
  sed -i '/^MARIADB_DATABASE=/d; /^MARIADB_USER=/d; /^MARIADB_PASSWORD=/d' "${STACK_ROOT}/.env" 2>/dev/null || true
fi

# Files removed from the repository (rsync of older versions did not delete them; a stale panel
# source file would break the Nuxt build).
for stale in \
  infra/scripts/site-rebuild.sh infra/scripts/site-app-restart.sh \
  infra/scripts/migrate-nuxt-to-node.sh infra/scripts/site-update.sh \
  panel/components/SiteEnvEditModal.vue panel/server/utils/site-env.ts \
  "panel/server/api/websites/[domain]/env.get.ts" "panel/server/api/websites/[domain]/env.put.ts" \
  "panel/server/api/websites/[domain]/update.post.ts" "panel/server/api/websites/[domain]/rebuild.post.ts"; do
  rm -f "${STACK_ROOT}/${stale}"
done
rm -rf "${STACK_ROOT}/infra/docker/php"

# Secret key for env groups / registry tokens (isolation.md §4). Losing it loses the secrets.
if ! grep -qE '^DPANEL_SECRETS_KEY=.+' "${STACK_ROOT}/.env"; then
  sed -i '/^DPANEL_SECRETS_KEY=/d' "${STACK_ROOT}/.env"
  echo "DPANEL_SECRETS_KEY=$(openssl rand -base64 32 2>/dev/null || python3 -c 'import base64,os;print(base64.b64encode(os.urandom(32)).decode())')" >> "${STACK_ROOT}/.env"
  chmod 600 "${STACK_ROOT}/.env"
  if [[ -f "${STACK_ROOT}/CREDENTIALS.txt" ]] && ! grep -q '^DPANEL_SECRETS_KEY=' "${STACK_ROOT}/CREDENTIALS.txt"; then
    {
      echo ""
      echo "# Encrypts site env groups and registry tokens. Back it up: losing it loses those secrets."
      grep '^DPANEL_SECRETS_KEY=' "${STACK_ROOT}/.env"
    } >> "${STACK_ROOT}/CREDENTIALS.txt"
  fi
  log "Generated DPANEL_SECRETS_KEY in .env (also in CREDENTIALS.txt) — keep a backup of it"
fi

# Session signing secret (panel sessions + phpMyAdmin signon). Missing → the panel fell back to a
# public default; create one (signs everybody out once).
if ! grep -qE '^PANEL_SESSION_SECRET=.{16,}' "${STACK_ROOT}/.env" || grep -qE '^PANEL_SESSION_SECRET=change-me-in-production' "${STACK_ROOT}/.env"; then
  sed -i '/^PANEL_SESSION_SECRET=/d' "${STACK_ROOT}/.env"
  echo "PANEL_SESSION_SECRET=$(openssl rand -base64 32 2>/dev/null | tr -dc 'a-zA-Z0-9' | head -c 48)" >> "${STACK_ROOT}/.env"
  chmod 600 "${STACK_ROOT}/.env"
  log "Generated PANEL_SESSION_SECRET in .env (everyone signs in again)"
fi

# API keys must belong to a site (D8). Remove the others; log only the count.
if [[ -f "${STACK_ROOT}/data/panel/api-keys.json" ]]; then
  removed_keys="$(python3 - "${STACK_ROOT}/data/panel/api-keys.json" <<'PY' || echo 0
import json, os, sys
path = sys.argv[1]
data = json.load(open(path))
keys = data.get("keys") if isinstance(data, dict) else []
keys = keys if isinstance(keys, list) else []
kept = [k for k in keys if isinstance(k, dict) and str(k.get("siteDomain") or "").strip()]
if len(kept) != len(keys):
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump({"keys": kept}, f, indent=2)
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)
print(len(keys) - len(kept))
PY
)"
  if [[ "${removed_keys}" =~ ^[0-9]+$ && "${removed_keys}" -gt 0 ]]; then
    log "Removed ${removed_keys} API key(s) without a site — create new site keys (Settings → API Keys)"
  fi
fi


run_nginx_reload() {
  [[ "${SKIP_NGINX_RELOAD}" -eq 0 ]] || return 0
  log "dpanel nginx-reload"
  bash "${STACK_ROOT}/infra/scripts/nginx-reload.sh" || die "nginx-reload failed"
}

if [[ "${SKIP_BUILD}" -eq 0 ]]; then
  log "Rebuilding panel..."
  bash "${STACK_ROOT}/infra/scripts/update-panel.sh" >> "${INSTALL_LOG}" 2>&1 \
    || die "Panel rebuild failed — see ${INSTALL_LOG}"
else
  log "Skipping panel rebuild (--no-build)"
fi

log "Rebuilding Docker services..."
cd "${STACK_ROOT}"
stack_compose build >> "${INSTALL_LOG}" 2>&1 || die "docker compose build failed"
stack_compose up -d --remove-orphans >> "${INSTALL_LOG}" 2>&1 || die "docker compose up failed"
# phpMyAdmin mounts single files (infra/phpmyadmin/*.php): a running container keeps the old file
# after rsync replaced it, and `up -d` does not recreate it — restart so the new files are used.
stack_compose restart phpmyadmin >> "${INSTALL_LOG}" 2>&1 || log "phpMyAdmin restart failed — run: docker compose restart phpmyadmin"

export STACK_ROOT
log "Waiting for panel container..."
wait_for_dpanel_ready 90 >> "${INSTALL_LOG}" 2>&1 || log "Panel still warming up — health will retry"

# Plain env group files (if any) → encrypted .env.enc.
converted="$(rt_secrets migrate 2>>"${INSTALL_LOG}" || echo "?")"
[[ "${converted}" == "0" ]] || log "Encrypted env group files: ${converted}"

[[ -n "${NEW_VER}" ]] && set_env_version "${NEW_VER}"

# Cloudflare Tunnel client (Settings → Tunnels) — installed by default when missing. Host package
# only: not part of the rollback snapshot (does not touch stack files).
if [[ "${DPANEL_SKIP_CLOUDFLARED:-}" != "1" ]] && ! command -v cloudflared >/dev/null 2>&1; then
  log "Installing cloudflared (Cloudflare Tunnel)..."
  bash "${STACK_ROOT}/infra/scripts/host-tunnel-host.sh" install >> "${INSTALL_LOG}" 2>&1 \
    || log "Warning: cloudflared install failed — install from panel Settings → Tunnels"
fi
# Tunnel units on the host (not in the snapshot: the new setting also works with the old code).
bash "${STACK_ROOT}/infra/scripts/host-tunnel-host.sh" repair-units >> "${INSTALL_LOG}" 2>&1 \
  || log "Warning: could not update Cloudflare tunnel units"

systemctl start unattended-upgrades.service unattended-upgrades.timer 2>/dev/null || true

if [[ "${SKIP_HEALTH_FIX}" -eq 0 && -f "${STACK_ROOT}/infra/scripts/health-check.sh" ]]; then
  log "dpanel health --fix (quick — nginx-reload runs once after)"
  export DPANEL_HEALTH_FROM_UPDATE=1
  _health_cmd=(bash "${STACK_ROOT}/infra/scripts/health-check.sh" --fix --from-update)
  if command -v stdbuf >/dev/null 2>&1; then
    _health_cmd=(stdbuf -oL -eL "${_health_cmd[@]}")
  fi
  if ! "${_health_cmd[@]}" 2>&1 | tee -a "${INSTALL_LOG}"; then
    if stack_compose ps --format '{{.Service}} {{.State}}' 2>/dev/null | grep -qE '^nginx running' \
      && stack_compose ps --format '{{.Service}} {{.State}}' 2>/dev/null | grep -qE '^dpanel running'; then
      log "WARNING: optional health checks failed — nginx and panel are running."
      log "Details: sudo dpanel health"
    else
      die "Health check failed — run: sudo dpanel health"
    fi
  fi
fi

run_nginx_reload

# Jail definitions and filters live in /etc/fail2ban on the host: bring them up to this version.
if command -v fail2ban-client >/dev/null 2>&1; then
  if systemctl is-active fail2ban >/dev/null 2>&1; then
    log "Applying Fail2ban jails..."
    bash "${STACK_ROOT}/infra/scripts/host-fail2ban-config-apply.sh" >> "${INSTALL_LOG}" 2>&1 \
      || log "Warning: Fail2ban jails not applied — see ${INSTALL_LOG}"
  else
    log "Fail2ban is stopped — start it, then save Settings → Fail2ban to apply the new jails"
  fi
fi

# Last gate: the panel must answer through nginx (a stack that "updated" but serves no panel
# is a failed update — roll back).
log "Checking the panel through nginx…"
verify_panel || die "Panel does not answer on http://${PANEL_DOMAIN}/api/ping after the update"

ROLLBACK_ARMED=0
prune_snapshots || true

# Catch-all rule of the Cloudflare tunnels: warn when it does not go to nginx (http://127.0.0.1:80).
# Changing it needs a Cloudflare API token, which dpanel does not keep (Settings → Tunnels → Set Rule).
while IFS= read -r line; do
  if [[ -n "${line}" ]]; then log "${line}"; fi
done < <(bash "${STACK_ROOT}/infra/scripts/host-tunnel-host.sh" check-catchall 2>>"${INSTALL_LOG}" || true)

log "Update complete — version ${NEW_VER:-${REMOTE_VER:-?}}"
log "Panel: http://${PANEL_DOMAIN}"
[[ -n "${SNAPSHOT_DIR}" ]] && log "Previous version kept for: sudo dpanel update-rollback ($(basename "${SNAPSHOT_DIR}"))"
exit 0
