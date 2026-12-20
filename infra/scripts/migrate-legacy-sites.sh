#!/usr/bin/env bash
# ONE-OFF migration: websites created by a dpanel older than the runtime model (sites.json entry,
# no data/panel/site-runtime/<slug>.json) → node / php presets of the runtime model.
# Delete this file and lib/migrate-legacy.mjs once every VPS has migrated; update.sh and
# dpanel-cli.sh then fall back to their normal behaviour.
#
#   sudo dpanel migrate-legacy --dry-run          what would happen, changes nothing
#   sudo dpanel migrate-legacy                    migrate every legacy site
#   sudo dpanel migrate-legacy <domain> [...]     only these sites (retry after a failure)
#   migrate-legacy-sites.sh --prepare             called by update.sh (no container work)
#
# Per site (online):
#   1. runtime state + settings (Database access on; Internal API on for Node — old containers
#      shared the "stack" network with mariadb and dpanel);
#   2. plan from the code already in apps/<domain> (no git pull — same version as before);
#      Node: the repo .env goes into the release like a panel deploy;
#   3. site-deploy.sh (build, start, health check, switch nginx);
#   4. remove the old container / compose fragment.
# Suspended / pending-delete sites only get the state: Deploy after Unsuspend / Restore.
# A failed site keeps a "Site is not deployed yet" vhost; fix and re-run with its domain.
# Old vhosts and the pre-update api-keys.json are kept in data/panel/legacy-migration/.
set -euo pipefail

STACK_ROOT="${STACK_ROOT:-/opt/stack}"
# shellcheck source=_helpers.sh
source "${STACK_ROOT}/infra/scripts/_helpers.sh"

MIG_DIR="${STACK_ROOT}/data/panel/legacy-migration"
MIG_JS="${STACK_ROOT}/infra/scripts/lib/migrate-legacy.mjs"
LOG_FILE="${STACK_ROOT}/logs/panel/migrate-legacy.log"

MODE="run"
DRY_RUN=0
ONLY=()
for arg in "$@"; do
  case "${arg}" in
    --prepare) MODE="prepare" ;;
    --dry-run) DRY_RUN=1 ;;
    -h|--help)
      sed -n '2,24p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    -*) echo "[dpanel] Unknown option: ${arg}" >&2; exit 2 ;;
    *)
      [[ "${arg}" =~ ${RT_DOMAIN_RE} ]] || { echo "[dpanel] Invalid domain: ${arg}" >&2; exit 2; }
      ONLY+=("${arg}")
      ;;
  esac
done

log() { echo "[dpanel] $(date '+%Y-%m-%d %H:%M:%S') $*"; }
die() { log "ERROR: $*"; exit 1; }

[[ "${EUID:-0}" -eq 0 ]] || die "Run as root: sudo dpanel migrate-legacy"
ensure_python3 >/dev/null || die "python3 required"
# shellcheck source=/dev/null
[[ -f "${STACK_ROOT}/.env" ]] && source "${STACK_ROOT}/.env"
PROJECT="$(_stack_project_name)"
mkdir -p "${MIG_DIR}/vhosts" "$(dirname "${LOG_FILE}")"
chmod 700 "${MIG_DIR}"

# domain SEP runtime SEP offline(0/1) for sites that still need migrating:
# no runtime state, or a marker that is not "done" (a previous attempt failed).
legacy_sites() {
  STACK_ROOT="${STACK_ROOT}" PANEL_DOMAIN="${PANEL_DOMAIN:-}" "${PYBIN}" - <<'PY'
import json, os, re
root = os.environ["STACK_ROOT"]
panel = os.environ.get("PANEL_DOMAIN", "").lower()
dom_re = re.compile(r"^[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?$")
try:
    sites = json.load(open(os.path.join(root, "data", "panel", "sites.json")))
except Exception:
    sites = []
for s in sites if isinstance(sites, list) else []:
    d = str(s.get("domain") or "").strip()
    if not d or not dom_re.match(d) or d.lower() == panel:
        continue
    slug = re.sub(r"[^a-zA-Z0-9-]", "", d.replace(".", "-"))
    has_state = os.path.isfile(os.path.join(root, "data", "panel", "site-runtime", slug + ".json"))
    marker = {}
    try:
        marker = json.load(open(os.path.join(root, "data", "panel", "legacy-migration", slug + ".json")))
    except Exception:
        pass
    if has_state and (not marker or marker.get("status") == "done"):
        continue
    offline = bool(str(s.get("pendingDeleteAt") or "").strip() or str(s.get("suspendedAt") or "").strip())
    print("\x1f".join([d, str(s.get("runtime") or ""), "1" if offline else "0"]))
PY
}

# mark <domain> <status> [message]   → data/panel/legacy-migration/<slug>.json
mark() {
  local domain="$1" status="$2" msg="${3:-}"
  MIG_FILE="${MIG_DIR}/$(site_slug "${domain}").json" M_DOMAIN="${domain}" M_STATUS="${status}" M_MSG="${msg}" \
    "${PYBIN}" - <<'PY'
import json, os
from datetime import datetime, timezone
path = os.environ["MIG_FILE"]
try:
    data = json.load(open(path))
except Exception:
    data = {}
data.update({
    "domain": os.environ["M_DOMAIN"],
    "status": os.environ["M_STATUS"],
    "message": os.environ["M_MSG"],
    "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
})
tmp = path + ".tmp"
with open(tmp, "w") as f:
    json.dump(data, f, indent=2)
os.replace(tmp, path)
PY
}

marker_exists() {
  [[ -f "${MIG_DIR}/$(site_slug "$1").json" ]]
}

# node on the host, else inside the dpanel container (/opt/stack is mounted there).
mig_node() {
  if command -v node >/dev/null 2>&1; then
    STACK_ROOT="${STACK_ROOT}" node "${MIG_JS}" "$@"
    return $?
  fi
  local cid
  cid="$(_dpanel_container_id)"
  [[ -n "${cid}" ]] || { echo "[dpanel] ERROR: node not found on this host and the dpanel container is not running" >&2; return 1; }
  docker exec -i -e STACK_ROOT=/opt/stack "${cid}" node /opt/stack/infra/scripts/lib/migrate-legacy.mjs "$@"
}

# ——— prepare: keep what update.sh would otherwise lose, park legacy vhosts ———
# Old vhosts point at node-<slug> / php-fpm, which the update removes; nginx -t would then fail
# and quarantine every site vhost. They are saved and replaced by a "not deployed yet" vhost.
prepare() {
  local keys="${STACK_ROOT}/data/panel/api-keys.json"
  local backup="${MIG_DIR}/api-keys.backup.json"
  local domain runtime offline conf disabled saved

  if [[ -f "${keys}" && ! -f "${backup}" ]]; then
    if "${PYBIN}" -c "
import json, sys
data = json.load(open(sys.argv[1]))
keys = data.get('keys') if isinstance(data, dict) else []
sys.exit(0 if any(isinstance(k, dict) and not str(k.get('siteDomain') or '').strip() for k in keys or []) else 1)
" "${keys}" 2>/dev/null; then
      cp -p "${keys}" "${backup}"
      chmod 600 "${backup}"
      log "Saved API keys without a site to ${backup#"${STACK_ROOT}"/} (re-bound by migrate-legacy)"
    fi
  fi

  while IFS=$'\x1f' read -r domain runtime offline; do
    [[ -n "${domain}" ]] || continue
    conf="${STACK_ROOT}/infra/nginx/conf.d/${domain}.conf"
    disabled="${STACK_ROOT}/infra/nginx/conf.d/disabled/${domain}.conf"
    saved="${MIG_DIR}/vhosts/${domain}.conf"
    if ! marker_exists "${domain}"; then
      if [[ -f "${conf}" ]]; then
        cp -p "${conf}" "${saved}"
      elif [[ -f "${disabled}" ]]; then
        cp -p "${disabled}" "${saved}"
      fi
      mark "${domain}" pending "Created by an older dpanel (${runtime:-?}) — run: sudo dpanel migrate-legacy"
    fi
    if [[ "${offline}" == "0" ]]; then
      rm -f "${disabled}"
      write_nginx_pending_site "${domain}" >/dev/null 2>&1 || log "WARNING: could not write a placeholder vhost for ${domain}"
    fi
    log "Legacy site ${domain} (${runtime:-?}) parked until migration"
  done < <(legacy_sites)
}

# ——— API keys: bind old global keys to the site whose .env uses them ———
rebind_api_keys() {
  local dry="$1"
  [[ -f "${MIG_DIR}/api-keys.backup.json" ]] || return 0
  STACK_ROOT="${STACK_ROOT}" DRY="${dry}" "${PYBIN}" - <<'PY'
import json, os
root = os.environ["STACK_ROOT"]
dry = os.environ["DRY"] == "1"
backup = json.load(open(os.path.join(root, "data", "panel", "legacy-migration", "api-keys.backup.json")))
cur_path = os.path.join(root, "data", "panel", "api-keys.json")
try:
    current = json.load(open(cur_path))
except Exception:
    current = {"keys": []}
cur_keys = current.get("keys") if isinstance(current, dict) and isinstance(current.get("keys"), list) else []
cur_ids = {k.get("id") for k in cur_keys if isinstance(k, dict)}
try:
    sites = [str(s.get("domain") or "").strip() for s in json.load(open(os.path.join(root, "data", "panel", "sites.json")))]
except Exception:
    sites = []
env_text = {}
for d in sites:
    if not d:
        continue
    try:
        env_text[d] = open(os.path.join(root, "apps", d, ".env"), encoding="utf-8", errors="replace").read()
    except OSError:
        pass
changed = False
for k in (backup.get("keys") or []):
    if not isinstance(k, dict) or str(k.get("siteDomain") or "").strip():
        continue
    label = str(k.get("label") or k.get("id") or "?")
    if k.get("id") in cur_ids:
        continue
    value = str(k.get("key") or "")
    matches = [d for d, t in env_text.items() if value and value in t] if len(value) >= 12 else []
    if len(matches) != 1:
        print("[dpanel] API key \"%s\": %s — create a site key on the site page" % (
            label, "not used in any site .env" if not matches else "used by several sites (%s)" % ", ".join(matches)))
        continue
    perm = k.get("permission") if k.get("permission") in ("read", "read_write", "deploy") else "read_write"
    print("[dpanel] API key \"%s\" → %s (%s)%s" % (label, matches[0], perm, " [dry-run]" if dry else ""))
    if not dry:
        rec = dict(k)
        rec["siteDomain"] = matches[0].lower()
        rec["permission"] = perm
        cur_keys.append(rec)
        cur_ids.add(k.get("id"))
        changed = True
if changed:
    tmp = cur_path + ".tmp"
    with open(tmp, "w") as f:
        json.dump({"keys": cur_keys}, f, indent=2)
    os.chmod(tmp, 0o600)
    os.replace(tmp, cur_path)
PY
}

# settings.json: keep what exists, turn on the access the old container had.
write_settings() {
  local domain="$1" runtime="$2"
  S_FILE="${STACK_ROOT}/data/panel/site-runtime/$(site_slug "${domain}")/settings.json" S_RUNTIME="${runtime}" \
    "${PYBIN}" - <<'PY'
import json, os
path = os.environ["S_FILE"]
try:
    s = json.load(open(path))
    if not isinstance(s, dict):
        s = {}
except Exception:
    s = {}
for k, v in (("allowInternalApi", False), ("databaseAccess", False), ("webhook", None), ("registry", None), ("deployKey", None)):
    s.setdefault(k, v)
s["databaseAccess"] = True
if os.environ["S_RUNTIME"] == "node":
    s["allowInternalApi"] = True
os.makedirs(os.path.dirname(path), exist_ok=True)
tmp = path + ".tmp"
with open(tmp, "w") as f:
    json.dump(s, f, indent=2)
os.chmod(tmp, 0o600)
os.replace(tmp, path)
PY
}

# Things in the app folder the new model handles differently (names only, never values).
site_warnings() {
  local domain="$1" runtime="$2" app="${STACK_ROOT}/apps/${domain}"
  if [[ -L "${app}/.env" ]]; then
    echo "      ! .env is a symlink — the Node runtime refuses it"
  fi
  if [[ -f "${app}/.env" ]] && grep -qiE '^[[:space:]]*(export[[:space:]]+)?[A-Za-z0-9_]*REDIS[A-Za-z0-9_]*[[:space:]]*=' "${app}/.env"; then
    echo "      ! .env has REDIS settings — the shared redis is not reachable from sites any more"
  fi
  if [[ "${runtime}" == "node" && -f "${app}/.env" ]] \
    && grep -qE '^[[:space:]]*(export[[:space:]]+)?(MARIADB_ROOT_PASSWORD|REDIS_PASSWORD|PANEL_SESSION_SECRET)[[:space:]]*=' "${app}/.env"; then
    echo "      ! .env contains stack secrets — the app should use its own database user"
  fi
  if [[ "${runtime}" == "node" ]]; then
    echo "      · old Node containers also received the stack .env; the new one only gets apps/${domain}/.env"
    echo "        + env group \"app\" — an app that read e.g. MARIADB_ROOT_PASSWORD from the stack will fail"
  fi
}

# ——— migrate one site ———
migrate_site() {
  local domain="$1" legacy_runtime="$2" offline="$3"
  local runtime slug app commit release state_rt
  slug="$(site_slug "${domain}")"
  app="${STACK_ROOT}/apps/${domain}"
  case "${legacy_runtime}" in
    node|nuxt) runtime="node" ;;
    php) runtime="php" ;;
    *)
      log "${domain}: runtime \"${legacy_runtime}\" is not node / php — skipped"
      [[ "${DRY_RUN}" -eq 1 ]] || mark "${domain}" failed "Unknown legacy runtime ${legacy_runtime}"
      return 1
      ;;
  esac

  if [[ "${DRY_RUN}" -eq 1 ]]; then
    if [[ "${offline}" == "1" ]]; then
      echo "  - ${domain} (${runtime}, suspended / pending delete): state only — Deploy after Unsuspend / Restore"
    else
      echo "  - ${domain} (${runtime}): build from apps/${domain} (no git pull), deploy, remove old container"
    fi
    [[ -d "${app}" ]] || echo "      ! apps/${domain} is missing — will fail"
    if [[ "${runtime}" == "node" ]]; then
      [[ -f "${app}/package.json" ]] || echo "      ! no package.json — will fail"
      [[ -f "${app}/package-lock.json" ]] || echo "      · no package-lock.json — npm install (versions may differ)"
    else
      [[ -d "${app}/public" ]] || echo "      ! no public/ folder — nginx root is apps/${domain}/public"
    fi
    site_warnings "${domain}" "${runtime}"
    return 0
  fi

  log "━━ ${domain} (${runtime})"
  [[ -d "${app}" ]] || { mark "${domain}" failed "apps/${domain} is missing"; log "ERROR: apps/${domain} is missing"; return 1; }
  if [[ "${runtime}" == "node" && ! -f "${app}/package.json" ]]; then
    mark "${domain}" failed "No package.json"
    log "ERROR: apps/${domain}/package.json is missing — Node runtime needs a Nuxt app"
    return 1
  fi
  site_warnings "${domain}" "${runtime}"

  rt_py init-state "${domain}" "${runtime}" || { mark "${domain}" failed "Could not write runtime state"; return 1; }
  state_rt="$(rt_state_get "${domain}" runtime)"
  if [[ "${state_rt}" != "${runtime}" ]]; then
    mark "${domain}" failed "Runtime state says ${state_rt}"
    log "ERROR: data/panel/site-runtime/${slug}.json has runtime ${state_rt}, expected ${runtime}"
    return 1
  fi
  write_settings "${domain}" "${runtime}" || { mark "${domain}" failed "Could not write settings"; return 1; }

  if [[ "${offline}" == "1" ]]; then
    mark "${domain}" done "Suspended / pending delete — Deploy after Unsuspend / Restore"
    log "${domain}: suspended or pending delete — state written; click Deploy after Unsuspend / Restore"
    return 0
  fi

  commit="$(git -c "safe.directory=${app}" -C "${app}" rev-parse HEAD 2>/dev/null || true)"
  [[ "${commit}" =~ ^[0-9a-f]{40}$ ]] || commit=""
  if ! release="$(mig_node plan "${domain}" "${runtime}" "${commit}")"; then
    mark "${domain}" failed "Could not prepare the release (see log)"
    return 1
  fi
  release="$(printf '%s' "${release}" | tail -1 | tr -d '[:space:]')"
  [[ "${release}" =~ ${RT_RELEASE_RE} ]] || { mark "${domain}" failed "Bad release id"; log "ERROR: bad release id"; return 1; }

  mark "${domain}" deploying "Release ${release}"
  log "${domain}: deploying release ${release} (code in apps/${domain}${commit:+, commit ${commit:0:12}})"
  if ! STACK_ROOT="${STACK_ROOT}" bash "${STACK_ROOT}/infra/scripts/site-deploy.sh" "${domain}" "${release}"; then
    mark "${domain}" failed "Deploy ${release} failed — logs/sites/${slug}/deploy-${release}.log"
    log "ERROR: ${domain} deploy failed — fix it, then: sudo dpanel migrate-legacy ${domain}"
    return 1
  fi

  # Old model leftovers (update.sh / nginx-reload usually removed them already).
  docker_stop_container_by_name "${PROJECT}-node-${slug}" >/dev/null 2>&1 || true
  docker_stop_container_by_name "${PROJECT}-nuxt-${slug}" >/dev/null 2>&1 || true
  rm -f "${STACK_ROOT}/compose.d/node-${slug}.yml" "${STACK_ROOT}/compose.d/nuxt-${slug}.yml"
  mark "${domain}" done "Release ${release}"
  log "${domain}: migrated ✓"
}

# ——— main ———

if [[ "${MODE}" == "prepare" ]]; then
  prepare
  exit 0
fi

# Must run on the updated stack (presets, no shared php-fpm).
[[ -f "${STACK_ROOT}/infra/docker/presets/node/Dockerfile" && -f "${STACK_ROOT}/infra/scripts/site-deploy.sh" ]] \
  || die "This stack is not updated yet — run: sudo dpanel update"
if grep -qE '^[[:space:]]{2}php-fpm:' "${STACK_ROOT}/compose.yml"; then
  die "compose.yml is from an older dpanel — run: sudo dpanel update"
fi

mapfile -t LEGACY < <(legacy_sites)
if [[ ${#ONLY[@]} -gt 0 ]]; then
  selected=()
  for want in "${ONLY[@]}"; do
    found=0
    for row in "${LEGACY[@]}"; do
      if [[ "${row%%$'\x1f'*}" == "${want}" ]]; then selected+=("${row}"); found=1; fi
    done
    [[ "${found}" -eq 1 ]] || log "WARNING: ${want} is not a legacy site waiting for migration — skipped"
  done
  LEGACY=("${selected[@]}")
fi

if [[ ${#LEGACY[@]} -eq 0 ]]; then
  log "No legacy websites to migrate."
  rebind_api_keys "${DRY_RUN}"
  exit 0
fi

if [[ "${DRY_RUN}" -eq 1 ]]; then
  echo "Legacy websites (${#LEGACY[@]}) — dry run, nothing changes:"
  for row in "${LEGACY[@]}"; do
    IFS=$'\x1f' read -r d r o <<<"${row}"
    migrate_site "${d}" "${r}" "${o}" || true
  done
  echo
  echo "API keys without a site:"
  if [[ -f "${MIG_DIR}/api-keys.backup.json" ]]; then rebind_api_keys 1; else echo "  (none saved)"; fi
  echo
  echo "Host: $(free -m 2>/dev/null | awk '/^Mem:/ {print $7 " MB RAM available"}'), $(df -h "${STACK_ROOT}" 2>/dev/null | awk 'NR==2 {print $4 " disk free"}')"
  echo "Node sites are built one at a time (npm ci + npm run build) — needs RAM and a few minutes each."
  exit 0
fi

exec > >(tee -a "${LOG_FILE}") 2>&1
log "Legacy migration start (${#LEGACY[@]} site(s)) — log ${LOG_FILE#"${STACK_ROOT}"/}"

[[ -n "$(_nginx_container_id)" ]] || die "nginx is not running — run: sudo dpanel nginx-reload"
command -v node >/dev/null 2>&1 || [[ -n "$(_dpanel_container_id)" ]] \
  || die "dpanel container is not running (needed for encryption) — run: sudo dpanel update"
grep -qE '^DPANEL_SECRETS_KEY=.+' "${STACK_ROOT}/.env" || die "DPANEL_SECRETS_KEY missing — run: sudo dpanel update"
[[ -n "$(_mariadb_container_id)" ]] || log "WARNING: mariadb is not running — sites that need the database will fail their health check"

# Idempotent: parks vhosts of sites update.sh did not see (e.g. update ran before this script).
prepare
nginx_test_stack 1 && nginx_reload_stack >/dev/null 2>&1 || log "WARNING: nginx test / reload failed before migration — deploys may be refused"

ok=()
failed=()
for row in "${LEGACY[@]}"; do
  IFS=$'\x1f' read -r d r o <<<"${row}"
  if migrate_site "${d}" "${r}" "${o}"; then ok+=("${d}"); else failed+=("${d}"); fi
done

rebind_api_keys 0 || log "WARNING: API key re-binding failed"

# Shared php-fpm of the old stack (orphan) once no legacy PHP site is left.
remaining_runtimes="$(legacy_sites | cut -d$'\x1f' -f2 || true)"
if ! grep -qx php <<<"${remaining_runtimes}"; then
  docker_stop_container_by_name "${PROJECT}-php" >/dev/null 2>&1 || true
fi

bash "${STACK_ROOT}/infra/scripts/site-network-ensure.sh" || log "WARNING: site-network-ensure reported a problem"
nginx_test_stack 1 && nginx_reload_stack >/dev/null 2>&1 || log "WARNING: nginx reload failed — run: sudo dpanel nginx-reload"

log "━━ Done: ${#ok[@]} migrated, ${#failed[@]} failed"
[[ ${#ok[@]} -gt 0 ]] && log "Migrated: ${ok[*]}"
if [[ ${#failed[@]} -gt 0 ]]; then
  log "Failed: ${failed[*]} — they show \"Site is not deployed yet\"."
  log "Fix the cause (log above), then: sudo dpanel migrate-legacy <domain>"
  log "Old vhosts: ${MIG_DIR#"${STACK_ROOT}"/}/vhosts/"
  exit 1
fi
log "All legacy sites migrated. Old images can be removed with: docker image prune"
