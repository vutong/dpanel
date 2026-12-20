#!/usr/bin/env bash
# Usage: site-runtime-switch.sh <domain> <runtime>
#
# Change runtime = remove the old runtime, then the panel deploys the new one (decision-log Q-switch).
# The panel already fetched the code into data/panel/site-runtime/<slug>/switch-src and checked the
# new configuration (dpanel.yml / preset) there. This script:
#   1. stops and removes every container, image, release network, compose file, plan and cron of
#      the site (no rollback to the old runtime);
#   2. replaces apps/<domain>/ with the fresh checkout (files not in git are gone);
#   3. writes the new runtime to sites.json and an empty runtime state (same nameSlug);
#   4. writes the "not deployed yet" vhost.
# Kept: env groups, settings (deploy key, webhook, registry, database access), site API keys,
# linked databases, public domains, resources, data/sites/<slug>/ (volumes), logs.
set -euo pipefail

STACK_ROOT="${STACK_ROOT:-/opt/stack}"
# shellcheck source=_helpers.sh
source "${STACK_ROOT}/infra/scripts/_helpers.sh"
ensure_python3 >/dev/null || { echo "[dpanel] python3 required" >&2; exit 2; }

DOMAIN="${1:-}"
RUNTIME="${2:-}"
[[ "${DOMAIN}" =~ ${RT_DOMAIN_RE} ]] || { echo "[dpanel] Invalid domain" >&2; exit 2; }
case "${RUNTIME}" in
  node|php|docker|compose|image|static) ;;
  *) echo "[dpanel] Unknown runtime" >&2; exit 2 ;;
esac
rt_has_state "${DOMAIN}" || { echo "[dpanel] ${DOMAIN} has no runtime state" >&2; exit 2; }

SLUG="$(site_slug "${DOMAIN}")"
APP_DIR="${STACK_ROOT}/apps/${DOMAIN}"
RT_SUB="${STACK_ROOT}/data/panel/site-runtime/${SLUG}"
STAGE="${RT_SUB}/switch-src"
SITES_FILE="${STACK_ROOT}/data/panel/sites.json"

log() { echo "[dpanel] $(date '+%Y-%m-%d %H:%M:%S') $*"; }

[[ -d "${STAGE}/.git" && ! -L "${STAGE}" ]] || { log "ERROR: new code was not fetched (switch-src missing)"; exit 1; }

site_ops_lock_acquire
trap site_ops_lock_release EXIT

OLD_RUNTIME="$(rt_state_get "${DOMAIN}" runtime || true)"
NS="$(rt_name_slug "${DOMAIN}")"
log "Switch runtime of ${DOMAIN}: ${OLD_RUNTIME:-?} → ${RUNTIME}"

# 1 — old runtime: containers, images, release networks, compose file, plans, cron.
mapfile -t ids < <(rt_site_container_ids "${DOMAIN}" "" -a)
if [[ ${#ids[@]} -gt 0 ]]; then
  docker rm -f "${ids[@]}" >/dev/null 2>&1 || true
  log "Removed ${#ids[@]} container(s)"
fi
mapfile -t images < <({ rt_py release-images "${DOMAIN}" 2>/dev/null || true; \
  docker images -q --filter "label=dpanel.site=${DOMAIN}" 2>/dev/null || true; } | sort -u)
for img in "${images[@]}"; do
  if [[ -n "${img}" ]] && docker rmi -f "${img}" >/dev/null 2>&1; then log "Removed image ${img}"; fi
done
rt_network_remove "dpsite-${NS}-blue"
rt_network_remove "dpsite-${NS}-green"
rm -f "$(rt_compose_file "${DOMAIN}")"
rm -rf "${RT_SUB}/plans"
rm -f "${RT_SUB}/cron.json" "${RT_SUB}/pending.json"

# 2 — code: apps/<domain>/ ← fresh checkout (same filesystem: /opt/stack).
rm -rf "${APP_DIR}"
mv "${STAGE}" "${APP_DIR}"
log "apps/${DOMAIN} replaced with the new checkout"

# 3 — registry + state.
export SITES_FILE DOMAIN RUNTIME
"${PYBIN}" <<'PY' || { log "ERROR: could not write sites.json"; exit 1; }
import json, os, sys
path = os.environ["SITES_FILE"]
with open(path) as f:
    sites = json.load(f)
found = False
for s in sites:
    if (s.get("domain") or "").lower() == os.environ["DOMAIN"].lower():
        s["runtime"] = os.environ["RUNTIME"]
        found = True
if not found:
    sys.exit(1)
tmp = path + ".tmp"
with open(tmp, "w") as f:
    json.dump(sites, f, indent=2)
os.replace(tmp, path)
PY
rt_py reset-state "${DOMAIN}" "${RUNTIME}" || { log "ERROR: could not write the runtime state"; exit 1; }
if [[ "${RUNTIME}" == "php" ]]; then
  site_fix_permissions "${DOMAIN}" quick || log "WARNING: some files could not be chowned — use Fix permissions"
fi

# 4 — vhost "not deployed yet" until the new release is live.
if site_write_vhost "${DOMAIN}" && nginx_test_stack 1 && nginx_reload_stack; then
  log "nginx: site offline until the new release is live"
else
  log "WARNING: nginx reload failed — the new deploy writes the vhost again"
fi
log "Runtime is now ${RUNTIME} — deploying"
