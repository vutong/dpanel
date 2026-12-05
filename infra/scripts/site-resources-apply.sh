#!/usr/bin/env bash
# Usage: site-resources-apply.sh <domain>
#
# Apply the per-service limits of the active release (the panel already split the new site
# ceiling and saved it in the plan — refreshPlanLimits) to the running containers with
# `docker update`. No restart. 0 = no limit.
set -euo pipefail

STACK_ROOT="${STACK_ROOT:-/opt/stack}"
# shellcheck source=_helpers.sh
source "${STACK_ROOT}/infra/scripts/_helpers.sh"

DOMAIN="${1:-}"
die() { printf '{"ok":false,"error":"%s"}\n' "$*" >&2; exit 1; }
[[ "${DOMAIN}" =~ ${RT_DOMAIN_RE} ]] || die "Usage: site-resources-apply.sh <domain>"
rt_has_state "${DOMAIN}" || die "Site has no runtime state"

updated=0
while IFS=$'\x1f' read -r container mem cpus; do
  [[ -n "${container}" ]] || continue
  docker inspect "${container}" >/dev/null 2>&1 || continue
  args=()
  if [[ -n "${mem}" ]]; then
    args+=(--memory "${mem}m" --memory-swap "${mem}m")
  else
    # Remove the limit. Some Docker versions refuse this on a running container → warning below,
    # the next deploy / Apply now creates the container without a limit.
    args+=(--memory 0 --memory-swap -1)
  fi
  if [[ -n "${cpus}" ]]; then
    args+=(--cpus "${cpus}")
  else
    args+=(--cpus 0)
  fi
  if docker update "${args[@]}" "${container}" >/dev/null 2>&1; then
    updated=$((updated + 1))
  else
    echo "[dpanel] WARNING: docker update failed for ${container} — limits apply on the next deploy" >&2
  fi
done < <(rt_py active-limits "${DOMAIN}")

printf '{"ok":true,"domain":"%s","containers":%d}\n' "${DOMAIN}" "${updated}"
