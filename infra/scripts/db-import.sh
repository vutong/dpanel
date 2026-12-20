#!/usr/bin/env bash
# Usage: db-import.sh <upload_id> <db_name>
# Imports data/db-imports/<id>.data (.sql or gzip) into <db_name> — same as
#   mariadb -u root <db_name> < file.sql
# streamed (works for dumps of several GB). Started detached by the panel
# (server/utils/db-imports.ts); output goes to data/db-imports/<id>.log and the
# final status to data/db-imports/<id>.import.json.
set -euo pipefail

STACK_ROOT="${STACK_ROOT:-/opt/stack}"
IMPORT_ID="${1:-}"
DB_NAME="${2:-}"
DIR="${STACK_ROOT}/data/db-imports"
RUN_FILE="${DIR}/${IMPORT_ID}.import.json"

log() { echo "[dpanel] $(date -u '+%Y-%m-%d %H:%M:%S') $*"; }

ensure_python_bin() {
  command -v python3 >/dev/null 2>&1 || { log "ERROR: python3 required"; exit 1; }
}

# finish <status> <error>: write final status unless the run was cancelled meanwhile.
finish() {
  local status="$1" error="${2:-}"
  RUN_FILE="${RUN_FILE}" ST="${status}" ERR="${error}" python3 - <<'PY' || true
import json, os
from datetime import datetime, timezone
path = os.environ["RUN_FILE"]
try:
    with open(path, encoding="utf-8") as f:
        run = json.load(f)
except (OSError, json.JSONDecodeError):
    run = {}
if run.get("status") in ("cancelled",):
    raise SystemExit(0)
run["status"] = os.environ["ST"]
run["finishedAt"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
run["error"] = os.environ.get("ERR") or None
tmp = f"{path}.{os.getpid()}.tmp"
with open(tmp, "w", encoding="utf-8") as f:
    json.dump(run, f, indent=2)
os.replace(tmp, path)
PY
}

fail() {
  log "ERROR: $*"
  finish error "$*"
  exit 1
}

ensure_python_bin
[[ "${IMPORT_ID}" =~ ^[a-f0-9-]{36}$ ]] || fail "Invalid upload id"
[[ -n "${DB_NAME}" && "${DB_NAME}" =~ ^[a-zA-Z0-9_]+$ ]] || fail "Invalid database name"
for protected in mysql information_schema performance_schema sys; do
  [[ "${DB_NAME,,}" == "${protected}" ]] && fail "Cannot import into system database: ${DB_NAME}"
done

FILE="${DIR}/${IMPORT_ID}.data"
PROGRESS="${DIR}/${IMPORT_ID}.progress"
[[ -f "${FILE}" ]] || fail "Uploaded file not found"

cd "${STACK_ROOT}"
# shellcheck source=_helpers.sh
source "${STACK_ROOT}/infra/scripts/_helpers.sh"

trap 'finish error "Import interrupted"; exit 130' INT TERM

exists="$(stack_compose exec -T mariadb sh -c \
  'MYSQL_PWD="$MARIADB_ROOT_PASSWORD" exec mariadb -u root -N -e "SELECT 1 FROM information_schema.schemata WHERE schema_name = '"'"'$1'"'"'"' \
  sh "${DB_NAME}" 2>/dev/null | tr -d '[:space:]' || true)"
[[ "${exists}" == "1" ]] || fail "Database ${DB_NAME} does not exist"

size="$(stat -c %s "${FILE}" 2>/dev/null || wc -c <"${FILE}")"
log "Importing ${size} bytes into database ${DB_NAME}…"

if [[ "${DPANEL_IMPORT_SCOPED:-}" == "1" ]]; then
  # Started by a panel user (not owner/admin): the dump runs as a temporary account that can only
  # touch ${DB_NAME}, with the client sandboxed (no \! shell, no source/tee, no LOAD DATA LOCAL),
  # so a crafted file cannot reach other databases or the mariadb container.
  SCOPED_ACCOUNT="dpi_$(printf '%s' "${IMPORT_ID}" | tr -d '-' | cut -c1-16)"
  grant_json="$(bash "${STACK_ROOT}/infra/scripts/db-scoped-account.sh" grant "${SCOPED_ACCOUNT}" "${DB_NAME}")" \
    || fail "Could not create the import account"
  MYSQL_PWD="$(printf '%s' "${grant_json}" | python3 -c 'import json,sys; print(json.load(sys.stdin)["password"])')"
  export MYSQL_PWD
  drop_scoped() { bash "${STACK_ROOT}/infra/scripts/db-scoped-account.sh" drop "${SCOPED_ACCOUNT}" >/dev/null 2>&1 || true; }
  trap 'drop_scoped; finish error "Import interrupted"; exit 130' INT TERM
  trap drop_scoped EXIT
  MARIADB_CONTAINER="$(stack_compose ps -q mariadb 2>/dev/null | head -1)"
  [[ -n "${MARIADB_CONTAINER}" ]] || fail "mariadb container is not running"
  log "Running as limited account ${SCOPED_ACCOUNT} (only ${DB_NAME})"
  set +e
  # `-e MYSQL_PWD` without a value: docker copies it from this environment (never on argv).
  python3 "${STACK_ROOT}/infra/scripts/lib/db_import_stream.py" "${FILE}" "${PROGRESS}" \
    | docker exec -i -e MYSQL_PWD "${MARIADB_CONTAINER}" \
        mariadb -u "${SCOPED_ACCOUNT}" --sandbox --local-infile=0 --max-allowed-packet=1G --database="${DB_NAME}"
  codes=("${PIPESTATUS[@]}")
  set -e
else
# Root password stays inside the mariadb container (MYSQL_PWD from its own env), never on argv.
set +e
python3 "${STACK_ROOT}/infra/scripts/lib/db_import_stream.py" "${FILE}" "${PROGRESS}" \
  | stack_compose exec -T mariadb sh -c \
      'MYSQL_PWD="$MARIADB_ROOT_PASSWORD" exec mariadb -u root --max-allowed-packet=1G --database="$1"' \
      sh "${DB_NAME}"
codes=("${PIPESTATUS[@]}")
set -e
fi

if [[ "${codes[1]:-1}" -ne 0 ]]; then
  fail "mariadb exited with code ${codes[1]:-?} (see log for the failing statement)"
fi
if [[ "${codes[0]:-1}" -ne 0 ]]; then
  fail "Reading the uploaded file failed (code ${codes[0]:-?})"
fi

trap - INT TERM
log "Import finished: ${DB_NAME}"
finish ok ""
