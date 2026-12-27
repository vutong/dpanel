#!/usr/bin/env bash
# Scan apps/ or apps/<domain>/ with ClamAV. Outputs JSON on last line.
set -euo pipefail

STACK_ROOT="${STACK_ROOT:-/opt/stack}"
TARGET="${1:-}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=host-chroot.sh
source "${SCRIPT_DIR}/host-chroot.sh"

die() { echo "{\"ok\":false,\"error\":\"$*\"}" >&2; exit 1; }

# Normalize target — only under apps/
[[ "${TARGET}" == apps ]] && TARGET=""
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

# SCAN_PATH / VOL_PATH only hold characters validated above, so single quotes are safe.
CMD="SCAN_PATH='${SCAN_PATH}'; VOL_PATH='${VOL_PATH}'
$(cat <<'HOST'
if ! command -v clamscan >/dev/null 2>&1; then
  echo "clamav not installed"; exit 1
fi
paths=()
[[ -d "$SCAN_PATH" ]] && paths+=("$SCAN_PATH")
[[ -d "$VOL_PATH" ]] && paths+=("$VOL_PATH")
if [[ ${#paths[@]} -eq 0 ]]; then
  echo "scan path not found: $SCAN_PATH"; exit 1
fi
# Prefer the daemon. --stream sends file contents: the Ubuntu AppArmor profile of clamd does not
# allow /opt/stack, and that also applies to descriptors passed with --fdpass.
# Exit codes: 0 clean, 1 infected, 2 error. On error scan again with clamscan.
rc=2
if systemctl is-active clamav-daemon >/dev/null 2>&1 && command -v clamdscan >/dev/null 2>&1; then
  clamdscan -i --no-summary --stream "${paths[@]}" 2>&1; rc=$?
  [[ $rc -le 1 ]] || echo "clamdscan failed (exit $rc), falling back to clamscan"
fi
if [[ $rc -gt 1 ]]; then
  clamscan -r -i --no-summary "${paths[@]}" 2>&1; rc=$?
fi
echo "DPANEL_SCAN_RC=$rc"
HOST
)"

command -v python3 >/dev/null 2>&1 || die "python3 required"

# Output goes through a file: a long log does not fit in an environment variable (128 KB limit).
OUT_FILE="$(mktemp)"
trap 'rm -f "${OUT_FILE}"' EXIT

if [[ -f /.dockerenv ]] && command -v docker >/dev/null 2>&1; then
  host_exec_capture "${CMD}" > "${OUT_FILE}" || true
else
  bash -lc "${CMD}" > "${OUT_FILE}" 2>&1 || true
fi

STACK_ROOT="${STACK_ROOT}" TARGET="${TARGET}" VOL_PATH="${VOL_PATH}" SCAN_OUT_FILE="${OUT_FILE}" python3 - <<'PY'
import json, os, re

stack = os.environ.get("STACK_ROOT", "/opt/stack")
target = os.environ.get("TARGET", "")
with open(os.environ["SCAN_OUT_FILE"], encoding="utf-8", errors="replace") as f:
    raw = f.read()

# No exit code line = the scan never ran to the end (docker / chroot / ClamAV missing).
rc = None
m = re.search(r"^DPANEL_SCAN_RC=(\d+)\s*$", raw, re.M)
if m:
    rc = int(m.group(1))
    raw = raw[:m.start()] + raw[m.end():]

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
seen = set()
for line in raw.splitlines():
    line = line.strip()
    if not line.endswith("FOUND"):
        continue
    # /opt/stack/apps/domain.com/file.php: Eicar-Test-Signature FOUND
    path = line.rsplit(":", 1)[0].strip()
    if path in seen:
        continue
    seen.add(path)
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

# Never report "clean" when ClamAV failed. Hits found before an error are still reported.
ok = rc in (0, 1) or bool(infected)
result = {
    "ok": ok,
    "target": target or "all",
    "scanPath": f"/opt/stack/apps/{target}" if target else "/opt/stack/apps",
    "volumesPath": os.environ.get("VOL_PATH", ""),
    "infectedCount": len(infected),
    "infected": infected,
    "logTail": raw[-8000:] if len(raw) > 8000 else raw,
}
if not ok:
    lines = [l.strip() for l in raw.splitlines() if l.strip()]
    reason = lines[-1][:300] if lines else "no output"
    result["error"] = f"ClamAV scan failed (exit {rc}): {reason}" if rc is not None else f"ClamAV scan did not run: {reason}"
print(json.dumps(result))
PY
