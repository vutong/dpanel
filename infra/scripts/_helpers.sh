#!/usr/bin/env bash
# Shared helpers for /opt/stack/infra/scripts (source, do not execute directly).

STACK_ROOT="${STACK_ROOT:-/opt/stack}"

ensure_python3() {
  if command -v python3 >/dev/null 2>&1; then
    PYBIN="$(command -v python3)"
    return 0
  fi
  if command -v python >/dev/null 2>&1 && python -c 'import json' 2>/dev/null; then
    PYBIN="$(command -v python)"
    return 0
  fi
  if [[ "${EUID:-0}" -ne 0 ]]; then
    echo "[dpanel] python3 is required. Rebuild panel: dpanel update  OR  apt/apk install python3 on host" >&2
    return 1
  fi
  echo "[dpanel] Installing python3..." >&2
  if command -v apk >/dev/null 2>&1; then
    apk add --no-cache python3
  elif command -v apt-get >/dev/null 2>&1; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -qq
    apt-get install -y python3-minimal
  else
    echo "[dpanel] No apk/apt — install python3 manually" >&2
    return 1
  fi
  PYBIN="$(command -v python3)"
  [[ -n "${PYBIN}" ]]
}

# Colon-separated dirs for the docker compose CLI plugin (panel container often lacks it).
_stack_compose_plugin_dirs() {
  local -a dirs=()
  local d
  for d in \
    /usr/libexec/docker/cli-plugins \
    /usr/local/lib/docker/cli-plugins \
    /usr/lib/docker/cli-plugins; do
    if [[ -d "$d" ]] && [[ -x "$d/docker-compose" || -f "$d/docker-compose" ]]; then
      dirs+=("$d")
    fi
  done
  if [[ ${#dirs[@]} -gt 0 ]]; then
    local IFS=:
    echo "${dirs[*]}"
  fi
}

# docker compose for the main stack (compose.yml only). Sites run as their own compose
# projects (dpsite-<slug>, compose.d/sites/<slug>.yml) — see _runtime.sh.
stack_compose() {
  local -a args=(-f "${STACK_ROOT}/compose.yml")
  local plugin_dirs

  plugin_dirs="$(_stack_compose_plugin_dirs)"
  if [[ -n "${plugin_dirs}" ]]; then
    if DOCKER_CLI_PLUGIN_EXTRA_DIRS="${plugin_dirs}" docker compose version &>/dev/null 2>&1; then
      DOCKER_CLI_PLUGIN_EXTRA_DIRS="${plugin_dirs}" docker compose "${args[@]}" "$@"
      return $?
    fi
  fi
  if docker compose version &>/dev/null 2>&1; then
    docker compose "${args[@]}" "$@"
    return $?
  fi
  if command -v docker-compose &>/dev/null 2>&1; then
    docker-compose "${args[@]}" "$@"
    return $?
  fi
  echo "[dpanel] ERROR: docker compose unavailable (rebuild panel: sudo dpanel update)" >&2
  return 1
}

_stack_compose_available() {
  local plugin_dirs
  plugin_dirs="$(_stack_compose_plugin_dirs)"
  if [[ -n "${plugin_dirs}" ]] && DOCKER_CLI_PLUGIN_EXTRA_DIRS="${plugin_dirs}" docker compose version &>/dev/null 2>&1; then
    return 0
  fi
  docker compose version &>/dev/null 2>&1 && return 0
  command -v docker-compose &>/dev/null 2>&1
}

_stack_project_name() {
  local p="dpanel"
  if [[ -f "${STACK_ROOT}/.env" ]]; then
    # shellcheck source=/dev/null
    source "${STACK_ROOT}/.env"
    p="${COMPOSE_PROJECT_NAME:-dpanel}"
  fi
  echo "${p}"
}

# Running nginx container (works with plain docker CLI — no compose plugin required).
_nginx_container_id() {
  local project cid
  project="$(_stack_project_name)"
  cid="$(docker ps -q -f "name=^${project}-nginx\$" -f "status=running" 2>/dev/null | head -1)"
  [[ -n "${cid}" ]] && { echo "${cid}"; return 0; }
  cid="$(docker ps -q -f "name=nginx" -f "status=running" 2>/dev/null | head -1)"
  [[ -n "${cid}" ]] && echo "${cid}"
}

docker_stop_container_by_name() {
  local name="$1"
  [[ -n "${name}" ]] || return 0
  docker stop "${name}" 2>/dev/null || true
  docker rm -f "${name}" 2>/dev/null || true
}

# Serialize site create/delete Docker work (avoids concurrent compose → panel 502).
_site_ops_lock_dir() {
  echo "${STACK_ROOT}/data/panel/.site-ops.lock"
}

site_ops_lock_acquire() {
  local lock="$(_site_ops_lock_dir)"
  mkdir -p "$(dirname "${lock}")"
  local i
  for ((i = 0; i < 180; i++)); do
    if mkdir "${lock}" 2>/dev/null; then
      return 0
    fi
    sleep 1
  done
  echo "[dpanel] WARNING: site ops lock busy — proceeding anyway" >&2
  return 0
}

site_ops_lock_release() {
  rmdir "$(_site_ops_lock_dir)" 2>/dev/null || true
}

site_op_status_file() {
  local domain="$1"
  mkdir -p "${STACK_ROOT}/data/panel/site-ops"
  echo "${STACK_ROOT}/data/panel/site-ops/${domain}.json"
}

# Panel polls data/panel/site-ops/<domain>.json for pull/rebuild progress.
site_op_status_write() {
  local domain="$1" op="$2" status="$3" message="${4:-}"
  ensure_python3 >/dev/null 2>&1 || {
    echo "[dpanel] WARNING: site_op_status_write skipped (python3 unavailable)" >&2
    return 1
  }
  local path
  path="$(site_op_status_file "${domain}")"
  export STATUS_PATH="${path}" DOMAIN="${domain}" OP="${op}" STATUS="${status}" MSG="${message}"
  "${PYBIN}" <<'PY'
import json, os
from datetime import datetime, timezone

path = os.environ["STATUS_PATH"]
data = {
    "domain": os.environ["DOMAIN"],
    "op": os.environ["OP"],
    "status": os.environ["STATUS"],
    "message": os.environ.get("MSG") or "",
    "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
}
with open(path, "w", encoding="utf-8") as f:
    json.dump(data, f, indent=2)
PY
}

# PHP-FPM www-data on Alpine php:8.3-fpm-alpine (must match panel/server/utils/site-files.ts).
PHP_FPM_UID=82
PHP_FPM_GID=82

# Fix owner/mode for PHP sites after Git pull or manual FTP/upload.
# mode: quick (chown wrong-owner + .env) | full (+ chmod writable dirs). No-op for Node. Returns 0 on ok.
site_fix_permissions() {
  local domain="$1"
  local mode="${2:-full}"
  local app_dir runtime chowned chown_failed env_fixed rc
  [[ -n "${domain}" ]] || return 0
  [[ "${mode}" == "quick" || "${mode}" == "full" ]] || mode="full"

  ensure_python3 >/dev/null 2>&1 || {
    echo "[dpanel] site_fix_permissions: python3 unavailable — skipped" >&2
    return 0
  }

  SITES_FILE="${STACK_ROOT}/data/panel/sites.json"
  export SITES_FILE DOMAIN="${domain}"
  runtime="$("${PYBIN}" -c "
import json, os, sys
path = os.environ.get('SITES_FILE', '')
domain = os.environ.get('DOMAIN', '')
if not path or not os.path.isfile(path):
    sys.exit(1)
with open(path) as f:
    for s in json.load(f):
        if s.get('domain') == domain:
            print(s.get('runtime') or '')
            sys.exit(0)
sys.exit(1)
" 2>/dev/null)" || return 0

  [[ "${runtime}" == "php" ]] || {
    echo "[dpanel] site_fix_permissions: skipped (runtime=${runtime:-unknown})" >&2
    return 0
  }

  app_dir="${STACK_ROOT}/apps/${domain}"
  [[ -d "${app_dir}" ]] || {
    echo "[dpanel] site_fix_permissions: app dir missing — skipped" >&2
    return 0
  }

  chowned=0
  chown_failed=0
  while IFS= read -r -d '' f; do
    if chown "${PHP_FPM_UID}:${PHP_FPM_GID}" "${f}" 2>/dev/null; then
      chowned=$((chowned + 1))
    else
      chown_failed=$((chown_failed + 1))
      echo "[dpanel] site_fix_permissions: chown failed: ${f}" >&2
    fi
  done < <(
    find "${app_dir}" -xdev \
      \( -path '*/node_modules' -o -path '*/node_modules/*' \
         -o -path '*/.git' -o -path '*/.git/*' \
         -o -path '*/vendor' -o -path '*/vendor/*' \
         -o -path '*/.output' -o -path '*/.output/*' \) -prune \
      -o \( ! -user "${PHP_FPM_UID}" -o ! -group "${PHP_FPM_GID}" \) -print0 2>/dev/null
  )

  env_fixed=0
  while IFS= read -r -d '' f; do
    if chmod 600 "${f}" 2>/dev/null; then
      env_fixed=$((env_fixed + 1))
    fi
  done < <(
    find "${app_dir}" -xdev \
      \( -path '*/node_modules' -o -path '*/node_modules/*' \
         -o -path '*/.git' -o -path '*/.git/*' \
         -o -path '*/vendor' -o -path '*/vendor/*' \
         -o -path '*/.output' -o -path '*/.output/*' \) -prune \
      -o -name '.env' -type f -print0 2>/dev/null
  )

  if [[ "${mode}" == "full" ]]; then
    _site_fix_writable_tree() {
      local rel="$1"
      local tree="${app_dir}/${rel}"
      local dirs files
      [[ -d "${tree}" ]] || return 0
      dirs=0
      files=0
      while IFS= read -r -d '' d; do
        if chmod 775 "${d}" 2>/dev/null; then
          dirs=$((dirs + 1))
        fi
      done < <(find "${tree}" -xdev -type d -print0 2>/dev/null)
      while IFS= read -r -d '' f; do
        if chmod 664 "${f}" 2>/dev/null; then
          files=$((files + 1))
        fi
      done < <(find "${tree}" -xdev -type f -print0 2>/dev/null)
      echo "[dpanel] site_fix_permissions: ${rel}/ modes — ${dirs} dir(s), ${files} file(s)" >&2
    }

    for rel in storage bootstrap/cache wp-content/uploads wp-content/cache; do
      _site_fix_writable_tree "${rel}"
    done
  fi

  echo "[dpanel] site_fix_permissions (${mode}): chown ${chowned} path(s), chown failed ${chown_failed}, .env chmod ${env_fixed}" >&2

  rc=0
  if [[ "${chown_failed}" -gt 0 ]]; then
    echo "[dpanel] WARNING: site_fix_permissions: ${chown_failed} path(s) could not be chowned" >&2
    if [[ "${chown_failed}" -ge 5 || ( "${chown_failed}" -gt 0 && "${chowned}" -eq 0 ) ]]; then
      rc=1
    fi
  fi
  return "${rc}"
}

system_update_status_file() {
  mkdir -p "${STACK_ROOT}/data/panel"
  echo "${STACK_ROOT}/data/panel/system-update.json"
}

# Panel polls data/panel/system-update.json for dpanel update progress (Dashboard).
system_update_status_write() {
  local status="$1" message="${2:-}"
  ensure_python3 >/dev/null 2>&1 || {
    echo "[dpanel] WARNING: system_update_status_write skipped (python3 unavailable)" >&2
    return 1
  }
  local path
  path="$(system_update_status_file)"
  export STATUS_PATH="${path}" STATUS="${status}" MSG="${message}"
  "${PYBIN}" <<'PY'
import json, os
from datetime import datetime, timezone

path = os.environ["STATUS_PATH"]
data = {
    "op": os.environ.get("SYSTEM_OP") or "update",
    "status": os.environ["STATUS"],
    "message": os.environ.get("MSG") or "",
    "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
}
with open(path, "w", encoding="utf-8") as f:
    json.dump(data, f, indent=2)
PY
}

# compose.yml only (for nginx -t when compose.d should not affect the test).
stack_compose_base() {
  local -a args=(-f "${STACK_ROOT}/compose.yml")
  local plugin_dirs
  plugin_dirs="$(_stack_compose_plugin_dirs)"
  if [[ -n "${plugin_dirs}" ]]; then
    if DOCKER_CLI_PLUGIN_EXTRA_DIRS="${plugin_dirs}" docker compose version &>/dev/null 2>&1; then
      DOCKER_CLI_PLUGIN_EXTRA_DIRS="${plugin_dirs}" docker compose "${args[@]}" "$@"
      return $?
    fi
  fi
  if docker compose version &>/dev/null 2>&1; then
    docker compose "${args[@]}" "$@"
    return $?
  fi
  if command -v docker-compose &>/dev/null 2>&1; then
    docker-compose "${args[@]}" "$@"
    return $?
  fi
  return 1
}

nginx_container_running() {
  [[ -n "$(_nginx_container_id)" ]]
}

site_slug() {
  echo "$1" | tr '.' '-' | tr -cd 'a-zA-Z0-9-'
}

# Print wildcard base on line 1, extra domains (space-separated) on line 2.
_site_routing_read_json() {
  local routing_json="$1"
  [[ -f "${routing_json}" ]] || return 1

  if ensure_python3 >/dev/null 2>&1 && [[ -n "${PYBIN:-}" ]]; then
    "${PYBIN}" -c "
import json, sys
path = sys.argv[1]
try:
    with open(path) as f:
        data = json.load(f)
    wb = (data.get('wildcardBase') or '').strip().lower()
    extras = [str(x).strip().lower() for x in (data.get('extraDomains') or []) if str(x).strip()]
    print(wb)
    print(' '.join(extras))
except Exception:
    sys.exit(1)
" "${routing_json}" 2>/dev/null && return 0
  fi

  if command -v node >/dev/null 2>&1; then
    node -e "
const fs = require('fs');
const p = process.argv[1];
try {
  const data = JSON.parse(fs.readFileSync(p, 'utf8'));
  const wb = String(data.wildcardBase || '').trim().toLowerCase();
  const extras = (Array.isArray(data.extraDomains) ? data.extraDomains : [])
    .map(v => String(v || '').trim().toLowerCase()).filter(Boolean);
  console.log(wb);
  console.log(extras.join(' '));
} catch (e) {
  process.exit(1);
}
" "${routing_json}" 2>/dev/null && return 0
  fi

  return 1
}

# server_name list for a site: domain + wildcard base (www + *.) + extraDomains
# from data/panel/site-routing/<slug>.json. Same for every runtime (architecture.md §5).
site_server_names() {
  local domain="$1"
  local slug server_names wildcard_base extra_line routing_json
  local -a routing_lines=()
  slug="$(site_slug "$domain")"
  server_names="${domain}"
  routing_json="${STACK_ROOT}/data/panel/site-routing/${slug}.json"
  wildcard_base=""
  extra_line=""

  if [[ -f "${routing_json}" ]]; then
    if mapfile -t routing_lines < <(_site_routing_read_json "${routing_json}" 2>/dev/null) && [[ ${#routing_lines[@]} -ge 1 ]]; then
      wildcard_base="${routing_lines[0]}"
      extra_line="${routing_lines[1]:-}"
    else
      echo "[dpanel] ERROR: cannot parse ${routing_json} (install python3 or node on host)" >&2
      return 1
    fi
    if [[ -n "${wildcard_base}" ]]; then
      server_names="${server_names} ${wildcard_base} www.${wildcard_base} *.${wildcard_base}"
    fi
    if [[ -n "${extra_line}" ]]; then
      server_names="${server_names} ${extra_line}"
    fi
  fi
  echo "${server_names}"
}

# Write conf.d/<domain>.conf atomically from stdin.
_nginx_write_vhost_file() {
  local domain="$1"
  local dir="${STACK_ROOT}/infra/nginx/conf.d"
  local tmp
  mkdir -p "${dir}"
  tmp="$(mktemp "${dir}/.${domain}.XXXXXX")"
  cat >"${tmp}"
  chmod 644 "${tmp}"
  mv -f "${tmp}" "${dir}/${domain}.conf"
}

# Reverse proxy to a container (docker / compose / image / node). Upstream resolved at request
# time (resolver + set) so nginx starts even while the container is down.
write_nginx_proxy_site() {
  local domain="$1" upstream="$2"
  local names
  [[ "${upstream}" =~ ^[a-z0-9][a-z0-9.-]*:[0-9]{1,5}$ ]] || { echo "[dpanel] ERROR: bad upstream ${upstream}" >&2; return 1; }
  names="$(site_server_names "${domain}")" || return 1
  echo "[dpanel] nginx server_name for ${domain}: ${names}" >&2
  _nginx_write_vhost_file "${domain}" <<EOT
server {
    listen 80;
    server_name ${names};
    resolver 127.0.0.11 valid=10s ipv6=off;

    location / {
        set \$upstream ${upstream};
        proxy_pass http://\$upstream;
        proxy_http_version 1.1;
        proxy_connect_timeout 30s;
        proxy_send_timeout 300s;
        proxy_read_timeout 300s;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
EOT
}

# Static runtime: root = one release folder (apps/<domain>/.releases/<release>, seen by nginx under
# /var/www/apps). Symlinks and dotfiles are refused so a release cannot expose files outside it.
write_nginx_static_site() {
  local domain="$1" root="$2" spa="${3:-0}"
  local names fallback
  [[ "${root}" == "/var/www/apps/${domain}/.releases/"* ]] || { echo "[dpanel] ERROR: bad static root" >&2; return 1; }
  names="$(site_server_names "${domain}")" || return 1
  fallback='=404'
  [[ "${spa}" == "1" ]] && fallback='/index.html'
  _nginx_write_vhost_file "${domain}" <<EOT
server {
    listen 80;
    server_name ${names};
    root ${root};
    index index.html;
    disable_symlinks on;

    location ^~ /.well-known/ {
        try_files \$uri =404;
    }
    location ~ /\. {
        return 404;
    }
    location / {
        try_files \$uri \$uri/ ${fallback};
    }
}
EOT
}

# PHP preset: PHP goes to the site's own php-fpm container. Document root (plan phpDocRoot):
#   public → apps/<domain>/public (repo has public/: Laravel, Symfony)
#   .      → apps/<domain>        (repo root: WordPress, plain PHP); Composer files are hidden.
# Usage: write_nginx_fastcgi_site <domain> <upstream> [public|.]
write_nginx_fastcgi_site() {
  local domain="$1" upstream="$2" doc_root="${3:-public}"
  local names root deny_root=""
  [[ "${upstream}" =~ ^[a-z0-9][a-z0-9.-]*:[0-9]{1,5}$ ]] || { echo "[dpanel] ERROR: bad upstream ${upstream}" >&2; return 1; }
  names="$(site_server_names "${domain}")" || return 1
  case "${doc_root}" in
    .)
      root="/var/www/apps/${domain}"
      deny_root='
    location ~ ^/(vendor|node_modules)(/|$) {
        return 404;
    }
    location ~ ^/(composer\.(json|lock)|package(-lock)?\.json|dpanel\.yml)$ {
        return 404;
    }'
      ;;
    *) root="/var/www/apps/${domain}/public" ;;
  esac
  _nginx_write_vhost_file "${domain}" <<EOT
server {
    listen 80;
    server_name ${names};
    root ${root};
    index index.php index.html;
    resolver 127.0.0.11 valid=10s ipv6=off;
    client_max_body_size 64m;

    location ~ /\.(?!well-known) {
        return 404;
    }${deny_root}
    location / {
        try_files \$uri \$uri/ /index.php?\$query_string;
    }
    location ~ \.php\$ {
        try_files \$uri =404;
        set \$php_upstream ${upstream};
        fastcgi_pass \$php_upstream;
        fastcgi_index index.php;
        fastcgi_param SCRIPT_FILENAME \$document_root\$fastcgi_script_name;
        include fastcgi_params;
    }
}
EOT
}

# Site created but nothing deployed yet.
write_nginx_pending_site() {
  local domain="$1"
  local names
  names="$(site_server_names "${domain}")" || return 1
  _nginx_write_vhost_file "${domain}" <<EOT
server {
    listen 80;
    server_name ${names};

    location / {
        default_type text/plain;
        return 503 "Site is not deployed yet\n";
    }
}
EOT
}

# Write the vhost from data/panel/site-runtime/<slug>.json (active release).
site_write_vhost() {
  local domain="$1"
  local runtime upstream static_root spa
  if ! rt_has_state "${domain}"; then
    echo "[dpanel] ${domain}: no runtime state — vhost left unchanged" >&2
    return 1
  fi
  runtime="$(rt_state_get "${domain}" runtime)"
  upstream="$(rt_state_get "${domain}" activeUpstream)"
  static_root="$(rt_state_get "${domain}" activeStaticRoot)"
  spa="$(rt_state_get "${domain}" activeStaticSpa)"
  case "${runtime}" in
    static)
      if [[ -n "${static_root}" ]]; then
        write_nginx_static_site "${domain}" "${static_root}" "${spa}"
      else
        write_nginx_pending_site "${domain}"
      fi
      ;;
    php)
      if [[ -n "${upstream}" ]]; then
        write_nginx_fastcgi_site "${domain}" "${upstream}" "$(rt_state_get "${domain}" activeDocRoot)"
      else
        write_nginx_pending_site "${domain}"
      fi
      ;;
    *)
      if [[ -n "${upstream}" ]]; then
        write_nginx_proxy_site "${domain}" "${upstream}"
      else
        write_nginx_pending_site "${domain}"
      fi
      ;;
  esac
}

# Regenerate nginx vhost from data/panel/site-routing/<slug>.json (wildcard + extraDomains) and reload.
site_apply_nginx_routing() {
  local domain="$1"
  local slug routing_json
  [[ -n "${domain}" ]] || return 1
  slug="$(site_slug "${domain}")"
  routing_json="${STACK_ROOT}/data/panel/site-routing/${slug}.json"

  site_write_vhost "${domain}" || return 1

  if [[ -f "${routing_json}" ]] && grep -q '"wildcardBase"[[:space:]]*:[[:space:]]*"[^"]' "${routing_json}" 2>/dev/null; then
    if ! grep -qF '*.' "${STACK_ROOT}/infra/nginx/conf.d/${domain}.conf" 2>/dev/null; then
      echo "[dpanel] ERROR: wildcard configured in ${routing_json} but missing in nginx vhost" >&2
      return 1
    fi
  fi

  local conf_file="${STACK_ROOT}/infra/nginx/conf.d/${domain}.conf"
  if [[ -f "${routing_json}" ]] && ensure_python3 >/dev/null 2>&1 && [[ -n "${PYBIN:-}" ]]; then
    local missing_extras
    missing_extras="$("${PYBIN}" -c "
import json, re, sys
routing_path, conf_path = sys.argv[1], sys.argv[2]
try:
    with open(routing_path) as f:
        extras = [str(x).strip().lower() for x in (json.load(f).get('extraDomains') or []) if str(x).strip()]
except Exception:
    print('UNREADABLE')
    sys.exit(0)
try:
    text = open(conf_path).read()
except Exception:
    print('NOCONF')
    sys.exit(0)
m = re.search(r'server_name\\s+([^;]+);', text)
names = {n.strip().lower() for n in (m.group(1).split() if m else [])}
print(' '.join(h for h in extras if h not in names))
" "${routing_json}" "${conf_file}" 2>/dev/null || true)"
    if [[ "${missing_extras}" == "UNREADABLE" || "${missing_extras}" == "NOCONF" ]]; then
      echo "[dpanel] ERROR: cannot verify extraDomains in nginx vhost" >&2
      return 1
    fi
    if [[ -n "${missing_extras}" ]]; then
      echo "[dpanel] ERROR: extraDomains missing from nginx vhost: ${missing_extras}" >&2
      return 1
    fi
  fi

  nginx_test_stack 1 || return 1
  nginx_reload_stack 2>/dev/null || return 1
}

# Regenerate vhosts of every online site from its runtime state.
# Pending-delete and suspended sites stay offline until restore / unsuspend / purge.
sync_site_configs() {
  ensure_python3 >/dev/null 2>&1 || return 0
  local domain runtime offline has_state
  while IFS=$'\x1f' read -r domain runtime offline has_state; do
    [[ -n "${domain}" ]] || continue
    if [[ "${has_state}" != "1" ]]; then
      echo "[dpanel] WARNING: ${domain} (${runtime}) was created by an old dpanel version — delete and recreate it" >&2
      continue
    fi
    site_write_vhost "${domain}" || true
  done < <(rt_py sites 0)
}

# Quarantine nginx + stop containers for pending-delete and suspended sites.
ensure_pending_sites_offline() {
  ensure_python3 >/dev/null 2>&1 || return 0
  mkdir -p "${STACK_ROOT}/infra/nginx/conf.d/disabled"
  local domain runtime offline has_state active
  while IFS=$'\x1f' read -r domain runtime offline has_state; do
    [[ -n "${domain}" && "${offline}" == "1" ]] || continue
    active="${STACK_ROOT}/infra/nginx/conf.d/${domain}.conf"
    if [[ -f "${active}" ]]; then
      mv -f "${active}" "${STACK_ROOT}/infra/nginx/conf.d/disabled/${domain}.conf" 2>/dev/null || true
    fi
    site_runtime_stop "${domain}" || true
  done < <(rt_py sites 1)
}

# Main stack up, then put offline sites back offline and re-connect nginx to site networks
# (a recreated nginx container loses networks joined with `docker network connect`).
stack_compose_up_sites() {
  cd "${STACK_ROOT}"
  stack_compose up -d --remove-orphans 2>/dev/null || true
  ensure_pending_sites_offline
  bash "${STACK_ROOT}/infra/scripts/site-network-ensure.sh" 2>/dev/null || true
}

# Run a command with a wall-clock timeout (uses timeout(1) or portable background+kill).
# Exit 124 on timeout (GNU timeout convention).
run_with_timeout() {
  local secs="$1"
  shift
  [[ "${secs}" =~ ^[0-9]+$ ]] || secs=90
  if command -v timeout >/dev/null 2>&1; then
    timeout "${secs}" "$@"
    return $?
  fi
  # Portable fallback (Alpine/busybox without coreutils timeout).
  "$@" &
  local pid=$!
  (
    sleep "${secs}"
    if kill -0 "${pid}" 2>/dev/null; then
      kill -TERM "${pid}" 2>/dev/null || true
      sleep 2
      kill -KILL "${pid}" 2>/dev/null || true
    fi
  ) &
  local watchdog=$!
  local rc=0
  wait "${pid}" || rc=$?
  kill "${watchdog}" 2>/dev/null || true
  wait "${watchdog}" 2>/dev/null || true
  if [[ "${rc}" -eq 143 || "${rc}" -eq 137 ]]; then
    return 124
  fi
  return "${rc}"
}

# After site create from panel: reload nginx in the background (never "compose up nginx" —
# depends_on dpanel → 502 while the panel answers the request).
site_finalize_async() {
  local log_name="${1:-site-ops}"
  mkdir -p "${STACK_ROOT}/logs/node"
  nohup bash -c "
    sleep 0.5
    export STACK_ROOT='${STACK_ROOT}'
    cd \"\${STACK_ROOT}\"
    # shellcheck source=_helpers.sh
    source \"\${STACK_ROOT}/infra/scripts/_helpers.sh\"
    site_ops_lock_acquire
    nginx_reload_stack 2>/dev/null || true
    site_ops_lock_release
  " >> "${STACK_ROOT}/logs/node/${log_name}.log" 2>&1 &
  disown 2>/dev/null || true
}

# Background finish after site-delete.sh --purge removed registry + configs:
# containers, networks, images, compose file, app folder, data folders.
site_delete_finish_background() {
  local domain="$1"
  local slug="$2"
  local log_name="site-delete-${slug}"
  local delete_log="${STACK_ROOT}/logs/node/${log_name}.log"
  [[ "${domain}" =~ ^[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?$ ]] || return 1
  [[ "${slug}" =~ ^[a-zA-Z0-9-]+$ ]] || return 1
  mkdir -p "${STACK_ROOT}/logs/node"
  nohup bash -c "
    sleep 0.3
    export STACK_ROOT='${STACK_ROOT}'
    cd \"\${STACK_ROOT}\"
    # shellcheck source=_helpers.sh
    source \"\${STACK_ROOT}/infra/scripts/_helpers.sh\"
    site_ops_lock_acquire
    site_runtime_remove '${domain}' '${slug}' || true
    if [[ -d '${STACK_ROOT}/apps/${domain}' ]]; then
      rm -rf '${STACK_ROOT}/apps/${domain}'
      echo '[dpanel] Deleted apps/${domain}/' >&2
    fi
    prune_orphan_site_artifacts --no-up --docker-only 2>/dev/null || true
    nginx_reload_stack 2>/dev/null || true
    site_ops_lock_release
    echo '[dpanel] Site delete background done: ${domain}' >&2
    rm -f '${delete_log}' 2>/dev/null || true
  " >> "${delete_log}" 2>&1 &
  disown 2>/dev/null || true
}

# Wait until dpanel container healthcheck is healthy (or /api/ping responds).
wait_for_dpanel_ready() {
  local max_wait="${1:-90}"
  local i cid status out
  for ((i = 1; i <= max_wait; i++)); do
    cid="$(stack_compose ps -q dpanel 2>/dev/null | head -1)"
    if [[ -n "${cid}" ]]; then
      status="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "${cid}" 2>/dev/null || echo none)"
      if [[ "${status}" == "healthy" ]]; then
        return 0
      fi
      out="$(stack_compose exec -T dpanel wget -q -O- --timeout=2 http://127.0.0.1:3000/api/ping 2>/dev/null || true)"
      if printf '%s' "${out}" | grep -qE '"ok"[[:space:]]*:[[:space:]]*true'; then
        return 0
      fi
    fi
    sleep 1
  done
  return 1
}

# Wait until cache-collector container healthcheck is healthy (or cache is fresh).
wait_for_collector_healthy() {
  local max_wait="${1:-180}"
  local i cid status
  for ((i = 1; i <= max_wait; i++)); do
    cid="$(stack_compose ps -q cache-collector 2>/dev/null | head -1)"
    if [[ -z "${cid}" ]]; then
      sleep 1
      continue
    fi
    status="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "${cid}" 2>/dev/null || echo none)"
    if [[ "${status}" == "healthy" ]]; then
      return 0
    fi
    if [[ -f "${STACK_ROOT}/data/panel/cache/stats.json" ]] && bash "${STACK_ROOT}/infra/scripts/cache-collector-health.sh" 2>/dev/null; then
      return 0
    fi
    sleep 1
  done
  return 1
}

# nginx -t — prefer docker exec on the running nginx container (no compose plugin needed).
nginx_test_stack() {
  local quiet="${1:-1}"
  local cid
  cid="$(_nginx_container_id)"
  if [[ -n "${cid}" ]]; then
    if [[ "${quiet}" -eq 1 ]]; then
      docker exec "${cid}" nginx -t >/dev/null 2>&1
    else
      docker exec "${cid}" nginx -t
    fi
    return $?
  fi
  if [[ "${quiet}" -eq 1 ]]; then
    stack_compose_base run --rm --no-deps nginx nginx -t >/dev/null 2>&1 && return 0
    stack_compose run --rm --no-deps nginx nginx -t >/dev/null 2>&1
    return $?
  fi
  stack_compose_base run --rm --no-deps nginx nginx -t \
    || stack_compose run --rm --no-deps nginx nginx -t
}

# Reload nginx in the running container (plain docker only — compose exec/restart can disturb dpanel).
nginx_reload_stack() {
  local cid
  cid="$(_nginx_container_id)"
  if [[ -n "${cid}" ]]; then
    docker exec "${cid}" nginx -s reload 2>/dev/null && return 0
    docker restart "${cid}" 2>/dev/null && return 0
  fi
  return 1
}

site_runtime_from_registry() {
  local domain="$1"
  local sites_file="${STACK_ROOT}/data/panel/sites.json"
  [[ -f "${sites_file}" ]] || return 0
  ensure_python3 >/dev/null 2>&1 || return 0
  export SITES_FILE="${sites_file}" DOMAIN="${domain}"
  "${PYBIN}" -c "
import json, os, sys
domain = os.environ.get('DOMAIN', '')
with open(os.environ['SITES_FILE']) as f:
    for s in json.load(f):
        if s.get('domain') == domain:
            print(s.get('runtime') or '')
            sys.exit(0)
" 2>/dev/null || true
}

# Remove nginx / compose / container artifacts of domains no longer in sites.json.
# --no-up: skip "compose up --remove-orphans" (panel site-delete — full up restarts dpanel → 502).
# --docker-only: accepted for compatibility (site containers are always removed with docker rm).
prune_orphan_site_artifacts() {
  local skip_up=0
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --no-up) skip_up=1 ;;
      --docker-only) ;;
    esac
    shift
  done

  # shellcheck source=/dev/null
  [[ -f "${STACK_ROOT}/.env" ]] && source "${STACK_ROOT}/.env"
  local panel_domain="${PANEL_DOMAIN:-}"
  ensure_python3 >/dev/null 2>&1 || return 0

  local registered_domains="" d _r _o _s
  while IFS=$'\x1f' read -r d _r _o _s; do
    [[ -n "${d}" ]] && registered_domains="${registered_domains} ${d}"
  done < <(rt_py sites 1 2>/dev/null || true)
  registered_domains="${registered_domains} "

  _is_registered_domain() {
    [[ "${registered_domains}" == *" $1 "* ]]
  }

  local f domain slug project cid orphan
  # Encrypted secrets (deploy key, webhook, registry token, env groups) of removed sites.
  while IFS= read -r orphan; do
    [[ -n "${orphan}" ]] && echo "[dpanel] Removed orphan site data: ${orphan}" >&2
  done < <(rt_py prune-orphan-data 2>/dev/null || true)

  shopt -s nullglob
  for f in "${STACK_ROOT}"/infra/nginx/conf.d/*.conf "${STACK_ROOT}"/infra/nginx/conf.d/disabled/*.conf; do
    [[ -f "$f" ]] || continue
    domain="$(basename "$f" .conf)"
    [[ "${domain}" == "00-default-404" || "${domain}" == "10-panel" || "${domain}" == "00-panel" ]] && continue
    [[ -n "${panel_domain}" && "${domain}" == "${panel_domain}" ]] && continue
    if ! _is_registered_domain "${domain}"; then
      rm -f "$f"
    fi
  done

  # Site containers whose domain was removed (label dpanel.site).
  while IFS=' ' read -r cid domain; do
    [[ -n "${cid}" && -n "${domain}" ]] || continue
    if ! _is_registered_domain "${domain}"; then
      docker rm -f "${cid}" >/dev/null 2>&1 || true
    fi
  done < <(docker ps -a --filter "label=dpanel.site" --format '{{.ID}} {{.Label "dpanel.site"}}' 2>/dev/null || true)

  # Leftovers of the old Node model (compose.d/node-<slug>.yml, container <project>-node-<slug>).
  project="$(_stack_project_name)"
  for f in "${STACK_ROOT}"/compose.d/node-*.yml; do
    [[ -f "$f" ]] || continue
    slug="${f##*/node-}"
    slug="${slug%.yml}"
    docker_stop_container_by_name "${project}-node-${slug}"
    rm -f "$f"
  done
  shopt -u nullglob

  [[ "${skip_up}" -eq 1 ]] && return 0
  cd "${STACK_ROOT}"
  stack_compose up -d --remove-orphans 2>/dev/null || true
  ensure_pending_sites_offline
}

# Runtime helpers (deploy, rollback, networks, site containers).
# shellcheck source=_runtime.sh
source "${STACK_ROOT}/infra/scripts/_runtime.sh"
