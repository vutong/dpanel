#!/usr/bin/env bash
# Disk space used by each stack folder → data/panel/cache/disk-usage.json.
# Run by cache-collector-loop.sh. The file is rewritten after every folder, so the dashboard
# shows small folders at once; the others keep their previous size until they are measured.
set -euo pipefail

STACK_ROOT="${STACK_ROOT:-/opt/stack}"
CACHE_FILE="${STACK_ROOT}/data/panel/cache/disk-usage.json"
LABELS=(Infra:infra Panel:panel Logs:logs Applications:apps Data:data)

declare -A bytes=()
last_scan=""

if [[ -f "${CACHE_FILE}" ]]; then
  # One line, whatever the layout of the file.
  previous="$(tr -d ' \n\r' < "${CACHE_FILE}")"
  for entry in "${LABELS[@]}"; do
    sub="${entry#*:}"
    if [[ "${previous}" =~ \"path\":\"${sub}\",\"bytes\":([0-9]+) ]]; then
      bytes[${sub}]="${BASH_REMATCH[1]}"
    fi
  done
  [[ "${previous}" =~ \"scannedAt\":\"([0-9TZ:.-]+)\" ]] && last_scan="${BASH_REMATCH[1]}"
fi

write_result() {
  local scanning="$1" rows="" entry sub tmp now
  for entry in "${LABELS[@]}"; do
    sub="${entry#*:}"
    rows+="${rows:+,}{\"label\":\"${entry%%:*}\",\"path\":\"${sub}\",\"bytes\":${bytes[${sub}]:-null}}"
  done
  now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  tmp="${CACHE_FILE}.$$.tmp"
  printf '{"ok":true,"updatedAt":"%s","data":{"scanning":%s,"scannedAt":%s,"breakdown":[%s]}}\n' \
    "${now}" "${scanning}" "${last_scan:+\"}${last_scan:-null}${last_scan:+\"}" "${rows}" > "${tmp}"
  mv -f "${tmp}" "${CACHE_FILE}"
}

mkdir -p "$(dirname "${CACHE_FILE}")"
cd "${STACK_ROOT}"
paths=()
for entry in "${LABELS[@]}"; do
  sub="${entry#*:}"
  if [[ -d "${sub}" ]]; then paths+=("${sub}"); else bytes[${sub}]=0; fi
done
write_result true

# One du for all folders: a file hardlinked into two of them (update snapshots in data/ share the
# built panel in apps/) is counted once. du prints each folder as soon as it is done. It exits 1
# when a file disappears during the scan (MariaDB temp files); the totals are still valid.
measured=0
if [[ ${#paths[@]} -gt 0 ]]; then
  while IFS=$'\t' read -r size sub; do
    [[ "${size}" =~ ^[0-9]+$ ]] || continue
    bytes[${sub}]="${size}"
    measured=$((measured + 1))
    write_result true
  done < <(timeout 1800 du -sx --block-size=1 "${paths[@]}" 2>/dev/null || true)
fi

[[ "${measured}" -eq "${#paths[@]}" ]] && last_scan="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
write_result false
[[ "${measured}" -eq "${#paths[@]}" ]]
