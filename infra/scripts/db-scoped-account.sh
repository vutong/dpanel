#!/usr/bin/env bash
# MariaDB accounts limited to a list of databases — used for panel users (phpMyAdmin) and for
# imports started by a panel user. Root password stays inside the mariadb container.
#
# Usage:
#   db-scoped-account.sh grant <account> [db1,db2,...]
#       Create the account if missing, set a new random password, drop every privilege, then
#       GRANT ALL on each listed database only. Prints {"ok":true,"user":...,"password":...}.
#   db-scoped-account.sh drop <account>
#   db-scoped-account.sh drop-all <prefix>     drop every account named <prefix>* (dpu_ / dpi_)
#
# Account names: ^(dpu|dpi)_[a-z0-9]{4,40}$. Database names: ^[a-zA-Z0-9_]+$ (no system DBs).
set -euo pipefail

STACK_ROOT="${STACK_ROOT:-/opt/stack}"
ACTION="${1:-}"
ACCOUNT="${2:-}"
DBS="${3:-}"

die() { echo "{\"ok\":false,\"error\":\"$*\"}"; exit 1; }

cd "${STACK_ROOT}"
# shellcheck source=_helpers.sh
source "${STACK_ROOT}/infra/scripts/_helpers.sh"

# Run SQL from stdin as root inside the mariadb container.
root_sql() {
  stack_compose exec -T mariadb sh -c 'MYSQL_PWD="$MARIADB_ROOT_PASSWORD" exec mariadb -u root -N -B'
}

valid_account() { [[ "$1" =~ ^(dpu|dpi)_[a-z0-9]{4,40}$ ]]; }

case "${ACTION}" in
  grant)
    valid_account "${ACCOUNT}" || die "Invalid account name"
    # No openssl in the panel image (node:alpine): read /dev/urandom directly.
    password="$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')"
    [[ "${password}" =~ ^[a-f0-9]{48}$ ]] || die "Could not generate a password"
    sql="CREATE USER IF NOT EXISTS '${ACCOUNT}'@'%' IDENTIFIED BY '${password}';
ALTER USER '${ACCOUNT}'@'%' IDENTIFIED BY '${password}';
REVOKE ALL PRIVILEGES, GRANT OPTION FROM '${ACCOUNT}'@'%';"
    if [[ -n "${DBS}" ]]; then
      IFS=',' read -r -a list <<< "${DBS}"
      for db in "${list[@]}"; do
        [[ "${db}" =~ ^[a-zA-Z0-9_]+$ ]] || die "Invalid database name"
        case "${db,,}" in mysql|information_schema|performance_schema|sys) die "System database not allowed" ;; esac
        sql+=$'\n'"GRANT ALL PRIVILEGES ON \`${db}\`.* TO '${ACCOUNT}'@'%';"
      done
    fi
    sql+=$'\n'"FLUSH PRIVILEGES;"
    if ! err="$(printf '%s\n' "${sql}" | root_sql 2>&1 >/dev/null)"; then
      die "Could not update MariaDB account: $(printf '%s' "${err}" | tail -n 1 | tr -d '"\\' | head -c 200)"
    fi
    echo "{\"ok\":true,\"user\":\"${ACCOUNT}\",\"password\":\"${password}\"}"
    ;;
  drop)
    valid_account "${ACCOUNT}" || die "Invalid account name"
    printf "DROP USER IF EXISTS '%s'@'%%';\n" "${ACCOUNT}" | root_sql >/dev/null 2>&1 || die "Could not drop MariaDB account"
    echo '{"ok":true}'
    ;;
  drop-all)
    [[ "${ACCOUNT}" == "dpu_" || "${ACCOUNT}" == "dpi_" ]] || die "Invalid prefix"
    users="$(printf "SELECT User FROM mysql.user WHERE User LIKE '%s%%';\n" "${ACCOUNT//_/\\_}" | root_sql 2>/dev/null || true)"
    stmts=""
    while read -r u; do
      valid_account "${u}" || continue
      stmts+="DROP USER IF EXISTS '${u}'@'%';"$'\n'
    done <<< "${users}"
    [[ -n "${stmts}" ]] && { printf '%s' "${stmts}" | root_sql >/dev/null 2>&1 || die "Could not drop MariaDB accounts"; }
    echo '{"ok":true}'
    ;;
  *) die "Unknown action" ;;
esac
