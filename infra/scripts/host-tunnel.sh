#!/usr/bin/env bash
# Panel entry for Cloudflare Tunnels: runs host-tunnel-host.sh on the VPS host (chroot from the
# panel container, or directly when already on the host). Same arguments as host-tunnel-host.sh.
set -euo pipefail

STACK_ROOT="${STACK_ROOT:-/opt/stack}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=host-chroot.sh
source "${SCRIPT_DIR}/host-chroot.sh"

ACTION="${1:-status}"
ID="${2:-}"
[[ "${ACTION}" =~ ^(install|status|add|remove|restart|logs|set-api|remove-api)$ ]] || { echo '{"ok":false,"error":"Unknown action"}'; exit 1; }
[[ -z "${ID}" || "${ID}" =~ ^[0-9a-f-]{36}$ ]] || { echo '{"ok":false,"error":"Invalid tunnel id"}'; exit 1; }

host_exec "STACK_ROOT='${STACK_ROOT}' bash '${STACK_ROOT}/infra/scripts/host-tunnel-host.sh' ${ACTION} ${ID}"
