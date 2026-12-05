#!/usr/bin/env bash
# Usage: site-app-logs.sh <domain> [lines]
# Prints Docker logs of every container of the active release (stdout for the panel API).
set -euo pipefail

STACK_ROOT="${STACK_ROOT:-/opt/stack}"
# shellcheck source=_helpers.sh
source "${STACK_ROOT}/infra/scripts/_helpers.sh"

DOMAIN="${1:-}"
LINES="${2:-300}"

die() { echo "[dpanel] ERROR: $*" >&2; exit 1; }

[[ "${DOMAIN}" =~ ${RT_DOMAIN_RE} ]] || die "Invalid domain"
[[ "${LINES}" =~ ^[0-9]+$ ]] || die "lines must be a number"

if ! rt_has_state "${DOMAIN}"; then
  echo "[dpanel] ${DOMAIN} was created by an old dpanel version — delete it and create it again."
  exit 0
fi

mapfile -t containers < <(rt_py active-containers "${DOMAIN}" 2>/dev/null || true)
if [[ ${#containers[@]} -eq 0 ]]; then
  echo "[dpanel] Nothing is running yet — click Deploy on the site page."
  exit 0
fi

for c in "${containers[@]}"; do
  [[ -n "${c}" ]] || continue
  if [[ ${#containers[@]} -gt 1 ]]; then
    echo "==== ${c} ===="
  fi
  if ! docker inspect "${c}" >/dev/null 2>&1; then
    echo "[dpanel] Container ${c} not found — Deploy again."
    continue
  fi
  docker logs --tail "${LINES}" "${c}" 2>&1 || true
done
