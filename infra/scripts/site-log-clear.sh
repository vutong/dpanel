#!/usr/bin/env bash
# Usage: site-log-clear.sh <domain> <deploy|rollback|create|fix-permissions|container>
set -euo pipefail

STACK_ROOT="${STACK_ROOT:-/opt/stack}"
# shellcheck source=_helpers.sh
source "${STACK_ROOT}/infra/scripts/_helpers.sh"

DOMAIN="${1:-}"
OP="${2:-}"

die() { printf '{"ok":false,"error":"%s"}\n' "$*" >&2; exit 1; }

[[ "${DOMAIN}" =~ ${RT_DOMAIN_RE} ]] || die "Invalid domain"
case "${OP}" in
  deploy|rollback|create|fix-permissions|container) ;;
  *) die "op must be deploy, rollback, create, fix-permissions or container" ;;
esac

SLUG="$(site_slug "${DOMAIN}")"

if [[ "${OP}" == "container" ]]; then
  cleared=0
  while IFS= read -r c; do
    [[ -n "${c}" ]] || continue
    logpath="$(docker inspect --format='{{.LogPath}}' "${c}" 2>/dev/null || true)"
    if [[ -n "${logpath}" && -f "${logpath}" ]]; then
      : >"${logpath}"
      cleared=$((cleared + 1))
    fi
  done < <(rt_py active-containers "${DOMAIN}" 2>/dev/null || true)
  printf '{"ok":true,"domain":"%s","op":"container","cleared":"docker","containers":%d}\n' "${DOMAIN}" "${cleared}"
  exit 0
fi

mkdir -p "${STACK_ROOT}/logs/node"
LOG="${STACK_ROOT}/logs/node/site-${OP}-${SLUG}.log"
: >"${LOG}"
printf '{"ok":true,"domain":"%s","op":"%s","path":"%s"}\n' "${DOMAIN}" "${OP}" "${LOG}"
