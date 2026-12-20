#!/usr/bin/env bash
# Usage: site-create.sh <domain> <runtime> [github_url] [branch]
#   runtime: node | php | docker | compose | image | static (panel/utils/runtimes.ts)
#
# Registers the site, creates apps/<domain>/, an empty runtime state
# (data/panel/site-runtime/<slug>.json, releases: []) and a "not deployed yet" vhost.
# Code is fetched by the first deploy (site-git-sync.sh), started from the panel.
set -euo pipefail

STACK_ROOT="${STACK_ROOT:-/opt/stack}"
# shellcheck source=_helpers.sh
source "${STACK_ROOT}/infra/scripts/_helpers.sh"

DOMAIN="${1:-}"
RUNTIME="${2:-}"
GITHUB_URL="${3:-}"
BRANCH="${4:-}"

die() {
  printf '{"ok":false,"error":"%s"}\n' "$*" >&2
  exit 1
}

[[ -n "${DOMAIN}" && -n "${RUNTIME}" ]] || die "Missing domain or runtime"
[[ "${DOMAIN}" =~ ${RT_DOMAIN_RE} ]] || die "Invalid domain"
case "${RUNTIME}" in
  node|php|docker|compose|image|static) ;;
  *) die "Unknown runtime" ;;
esac
if [[ -n "${GITHUB_URL}" && ! "${GITHUB_URL}" =~ ^https://github\.com/[^/[:space:]]+/[^/[:space:]]+$ ]]; then
  die "Repository URL must be https://github.com/owner/repo"
fi
if [[ -n "${BRANCH}" ]] && { [[ ! "${BRANCH}" =~ ^[A-Za-z0-9._/-]{1,100}$ ]] || [[ "${BRANCH}" == -* || "${BRANCH}" == *..* ]]; }; then
  die "Invalid branch"
fi
ensure_python3 >/dev/null || die "python3 required"

# shellcheck source=/dev/null
[[ -f "${STACK_ROOT}/.env" ]] && source "${STACK_ROOT}/.env"
[[ "${DOMAIN}" != "${PANEL_DOMAIN:-}" ]] || die "This domain is the panel domain"

SITES_FILE="${STACK_ROOT}/data/panel/sites.json"
APP_DIR="${STACK_ROOT}/apps/${DOMAIN}"
SLUG="$(site_slug "${DOMAIN}")"

site_ops_lock_acquire
trap site_ops_lock_release EXIT

export SITES_FILE DOMAIN RUNTIME GITHUB_URL BRANCH
"${PYBIN}" <<'PY' || die "Site already exists"
import json, os, sys
from datetime import datetime, timezone

path = os.environ["SITES_FILE"]
domain = os.environ["DOMAIN"]
sites = []
if os.path.isfile(path):
    with open(path) as f:
        sites = json.load(f)
if any((s.get("domain") or "").lower() == domain.lower() for s in sites):
    sys.exit(1)
rec = {
    "domain": domain,
    "runtime": os.environ["RUNTIME"],
    "createdAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
}
if os.environ.get("GITHUB_URL"):
    rec["githubUrl"] = os.environ["GITHUB_URL"]
if os.environ.get("BRANCH"):
    rec["branch"] = os.environ["BRANCH"]
sites.append(rec)
tmp = path + ".tmp"
with open(tmp, "w") as f:
    json.dump(sites, f, indent=2)
os.replace(tmp, path)
PY

mkdir -p "${APP_DIR}"
if [[ -z "${GITHUB_URL}" && -z "$(ls -A "${APP_DIR}" 2>/dev/null || true)" ]]; then
  case "${RUNTIME}" in
    php) echo "Upload your PHP app here (nginx serves public/ if present, else this folder — chosen at Deploy)" >"${APP_DIR}/.gitkeep" ;;
    image) echo "Optional: dpanel.yml for the image runtime" >"${APP_DIR}/.gitkeep" ;;
    *) echo "Upload code with dpanel.yml (or set a GitHub repository), then Deploy" >"${APP_DIR}/.gitkeep" ;;
  esac
fi
if [[ "${RUNTIME}" == "php" ]]; then
  # With a GitHub repository the first deploy checks out into an empty folder; the document root
  # (public/ or the repository root) is chosen at deploy time.
  if [[ -z "${GITHUB_URL}" ]]; then mkdir -p "${APP_DIR}/public"; fi
  site_fix_permissions "${DOMAIN}" quick || true
fi

rt_py init-state "${DOMAIN}" "${RUNTIME}" || die "Could not write runtime state"
write_nginx_pending_site "${DOMAIN}" || die "Could not write nginx vhost"

printf '{"ok":true,"domain":"%s","runtime":"%s"}\n' "${DOMAIN}" "${RUNTIME}"

# Reload in the background: the panel must answer before nginx reloads.
site_finalize_async "site-create-${SLUG}"
