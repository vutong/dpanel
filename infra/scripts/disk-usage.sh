#!/usr/bin/env bash
# Disk space used by each stack folder (JSON on last line). Run by cache-collector-loop.sh.
set -euo pipefail

STACK_ROOT="${STACK_ROOT:-/opt/stack}"

out=""
for entry in Applications:apps Data:data Logs:logs Infra:infra Panel:panel; do
  label="${entry%%:*}"
  sub="${entry#*:}"
  bytes=0
  if [[ -d "${STACK_ROOT}/${sub}" ]]; then
    # du exits 1 when a file disappears during the scan (MariaDB temp files): the total is still valid.
    # After a timeout there is no total: null, not 0.
    line="$(timeout 1800 du -sx --block-size=1 "${STACK_ROOT}/${sub}" 2>/dev/null || true)"
    bytes="${line%%[!0-9]*}"
    bytes="${bytes:-null}"
  fi
  out+="${out:+,}{\"label\":\"${label}\",\"path\":\"${sub}\",\"bytes\":${bytes}}"
done
printf '{"breakdown":[%s]}\n' "${out}"
