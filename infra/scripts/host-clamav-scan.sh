#!/usr/bin/env bash
# Scan apps/ or apps/<domain>/ with ClamAV. Outputs JSON on last line.
set -euo pipefail

STACK_ROOT="${STACK_ROOT:-/opt/stack}"
TARGET="${1:-apps}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=host-chroot.sh
source "${SCRIPT_DIR}/host-chroot.sh"

die() { echo "{\"ok\":false,\"error\":\"$*\"}" >&2; exit 1; }

# Normalize target — only under apps/
TARGET="${TARGET#apps/}"
TARGET="${TARGET#/}"
if [[ -n "${TARGET}" && ! "${TARGET}" =~ ^[a-zA-Z0-9.-]+$ ]]; then
  die "Invalid domain/path"
fi

SCAN_PATH="/opt/stack/apps"
# Volumes declared in dpanel.yml (docker / compose / image sites keep uploads there, not in apps/).
VOL_PATH="/opt/stack/data/sites"
if [[ -n "${TARGET}" ]]; then
  SCAN_PATH="/opt/stack/apps/${TARGET}"
  VOL_PATH="/opt/stack/data/sites/$(echo "${TARGET}" | tr '.' '-' | tr -cd 'a-zA-Z0-9-')/volumes"
fi

CMD="
if ! command -v clamscan >/dev/null 2>&1; then
  echo 'clamav not installed' >&2; exit 1
fi
if [[ ! -d '${SCAN_PATH}' ]]; then
  echo 'scan path not found' >&2; exit 1
fi
paths=('${SCAN_PATH}')
[[ -d '${VOL_PATH}' ]] && paths+=('${VOL_PATH}')
# Prefer clamdscan if daemon up (--fdpass: the daemon user cannot open root-only site files);
# fallback clamscan
if systemctl is-active clamav-daemon >/dev/null 2>&1 && command -v clamdscan >/dev/null 2>&1; then
  clamdscan -i --no-summary --fdpass \"\${paths[@]}\" 2>&1 || true
else
  clamscan -r -i --no-summary \"\${paths[@]}\" 2>&1 || true
fi
"

if [[ -f /.dockerenv ]] && command -v docker >/dev/null 2>&1; then
  OUT="$(host_exec_capture "${CMD}")" || true
else
  OUT="$(bash -lc "${CMD}")" || true
fi

command -v python3 >/dev/null 2>&1 || die "python3 required"

STACK_ROOT="${STACK_ROOT}" TARGET="${TARGET}" VOL_PATH="${VOL_PATH}" SCAN_OUT="${OUT}" python3 - <<'PY'
import json, os, re

stack = os.environ.get("STACK_ROOT", "/opt/stack")
target = os.environ.get("TARGET", "")
raw = os.environ.get("SCAN_OUT", "")

def slug_of(domain):
    return re.sub(r"[^a-zA-Z0-9-]", "", domain.replace(".", "-"))

# data/sites/<slug>/volumes/... → domain (slug map from the site registry).
slug_to_domain = {}
try:
    with open(os.path.join(stack, "data", "panel", "sites.json"), encoding="utf-8") as f:
        for s in json.load(f) or []:
            d = str((s or {}).get("domain") or "").strip()
            if d:
                slug_to_domain[slug_of(d)] = d
except Exception:
    pass

infected = []
for line in raw.splitlines():
    line = line.strip()
    if not line.endswith("FOUND"):
        continue
    # /opt/stack/apps/domain.com/file.php: Eicar-Test-Signature FOUND
    path = line.rsplit(":", 1)[0].strip()
    if path.startswith("/opt/stack/apps/"):
        rel = path[len("/opt/stack/apps/"):]
        parts = rel.split("/", 1)
        domain = parts[0] if parts else None
        rel_path = parts[1] if len(parts) > 1 else ""
        infected.append({"path": path, "domain": domain, "relPath": rel_path, "line": line})
    elif path.startswith("/opt/stack/data/sites/"):
        rel = path[len("/opt/stack/data/sites/"):]
        parts = rel.split("/", 1)
        domain = slug_to_domain.get(parts[0]) if parts else None
        rel_path = parts[1] if len(parts) > 1 else ""
        infected.append({"path": path, "domain": domain, "relPath": rel_path, "line": line})

print(json.dumps({
    "ok": True,
    "target": target or "all",
    "scanPath": f"/opt/stack/apps/{target}" if target else "/opt/stack/apps",
    "volumesPath": os.environ.get("VOL_PATH", ""),
    "infectedCount": len(infected),
    "infected": infected,
    "logTail": raw[-8000:] if len(raw) > 8000 else raw,
}))
PY
