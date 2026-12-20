#!/usr/bin/env bash
set -euo pipefail
STACK_ROOT="${STACK_ROOT:-/opt/stack}"
MODE="${1:-}"

log() { echo "[dpanel] $*"; }
die() { log "ERROR: $*"; exit 1; }

cd "$STACK_ROOT"
# shellcheck source=_helpers.sh
source "${STACK_ROOT}/infra/scripts/_helpers.sh"
# shellcheck source=/dev/null
[[ -f .env ]] && source .env

PANEL_DOMAIN="${PANEL_DOMAIN:-panel.local}"

log "Purging expired soft-deleted sites..."
bash "${STACK_ROOT}/infra/scripts/site-purge-expired.sh" || true

PMA_ABSOLUTE_URI="http://${PANEL_DOMAIN}/mariadb/"
if grep -q '^PMA_ABSOLUTE_URI=' "${STACK_ROOT}/.env" 2>/dev/null; then
  sed -i "s|^PMA_ABSOLUTE_URI=.*|PMA_ABSOLUTE_URI=${PMA_ABSOLUTE_URI}|" "${STACK_ROOT}/.env"
else
  echo "PMA_ABSOLUTE_URI=${PMA_ABSOLUTE_URI}" >> "${STACK_ROOT}/.env"
fi

mkdir -p "${STACK_ROOT}/infra/nginx/conf.d"
touch "${STACK_ROOT}/logs/nginx/access.log" "${STACK_ROOT}/logs/nginx/error.log"

log "Removing orphan site artifacts (not in sites.json)..."
prune_orphan_site_artifacts

log "Writing site vhosts from runtime state..."
sync_site_configs

log "Starting stack, keeping offline sites offline, re-connecting site networks..."
stack_compose_up_sites

cat > "${STACK_ROOT}/infra/nginx/conf.d/00-default-404.conf" <<'EOF'
server {
    listen 80 default_server;
    server_name _;
    default_type text/plain;
    return 404;
}
EOF

cat > "${STACK_ROOT}/infra/nginx/conf.d/10-panel.conf" <<EOF
server {
    listen 80;
    server_name ${PANEL_DOMAIN};

    # phpMyAdmin: only with a panel session that may use it (owner/admin, or a user with the
    # Database permission on a site). Login inside phpMyAdmin is done by the panel (signon).
    location /mariadb/ {
        auth_request /_dpanel_pma_auth;
        error_page 401 403 = @dpanel_pma_login;
        proxy_pass http://phpmyadmin:80/;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_buffering off;
        proxy_redirect off;
    }

    location = /_dpanel_pma_auth {
        internal;
        proxy_pass http://dpanel_upstream/api/auth/pma-check;
        proxy_pass_request_body off;
        proxy_set_header Content-Length "";
        proxy_set_header Host \$host;
        proxy_set_header Cookie \$http_cookie;
        proxy_set_header Connection "";
    }

    location @dpanel_pma_login {
        return 302 /databases/phpmyadmin;
    }

    # Ticket redeem is for the phpmyadmin container only (inside the stack network).
    location = /api/internal/pma-redeem {
        return 404;
    }

    location ~ ^/api/(docker/stats|security/|websites/.+/operation|system/update/(operation|log)) {
        limit_req zone=panel_poll burst=30 nodelay;
        proxy_pass http://dpanel_upstream;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Connection "";
        proxy_connect_timeout 15s;
        proxy_send_timeout 120s;
        proxy_read_timeout 120s;
    }

    location / {
        limit_req zone=panel_api burst=80 nodelay;
        proxy_pass http://dpanel_upstream;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \$connection_upgrade;
        proxy_connect_timeout 15s;
        proxy_send_timeout 900s;
        proxy_read_timeout 900s;
    }
}

server {
    listen 8443 default_server;
    server_name _;

    # phpMyAdmin: only with a panel session that may use it (owner/admin, or a user with the
    # Database permission on a site). Login inside phpMyAdmin is done by the panel (signon).
    location /mariadb/ {
        auth_request /_dpanel_pma_auth;
        error_page 401 403 = @dpanel_pma_login;
        proxy_pass http://phpmyadmin:80/;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_buffering off;
        proxy_redirect off;
    }

    location = /_dpanel_pma_auth {
        internal;
        proxy_pass http://dpanel_upstream/api/auth/pma-check;
        proxy_pass_request_body off;
        proxy_set_header Content-Length "";
        proxy_set_header Host \$host;
        proxy_set_header Cookie \$http_cookie;
        proxy_set_header Connection "";
    }

    location @dpanel_pma_login {
        return 302 /databases/phpmyadmin;
    }

    # Ticket redeem is for the phpmyadmin container only (inside the stack network).
    location = /api/internal/pma-redeem {
        return 404;
    }

    location ~ ^/api/(docker/stats|security/|websites/.+/operation|system/update/(operation|log)) {
        limit_req zone=panel_poll burst=30 nodelay;
        proxy_pass http://dpanel_upstream;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Connection "";
        proxy_connect_timeout 15s;
        proxy_send_timeout 120s;
        proxy_read_timeout 120s;
    }

    location / {
        limit_req zone=panel_api burst=80 nodelay;
        proxy_pass http://dpanel_upstream;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \$connection_upgrade;
        proxy_connect_timeout 15s;
        proxy_send_timeout 900s;
        proxy_read_timeout 900s;
    }
}
EOF

rm -f "${STACK_ROOT}/infra/nginx/conf.d/00-panel.conf"

rm -f "${STACK_ROOT}/infra/nginx/conf.d/99-pma.conf" "${STACK_ROOT}/infra/nginx/conf.d/99-mariadb.conf"

log "Testing nginx configuration..."
if ! nginx_test_stack 1; then
  log "nginx configuration errors:"
  nginx_test_stack 0 2>&1 | tail -15 || true
  log "Invalid config in ${STACK_ROOT}/infra/nginx/conf.d/"
  log "Quarantining broken site configs (keeping panel + default-404)..."
  mkdir -p "${STACK_ROOT}/infra/nginx/conf.d/disabled"
  for f in "${STACK_ROOT}"/infra/nginx/conf.d/*.conf; do
    [[ -f "$f" ]] || continue
    base="$(basename "$f")"
    [[ "$base" == "00-default-404.conf" || "$base" == "10-panel.conf" ]] && continue
    mv -f "$f" "${STACK_ROOT}/infra/nginx/conf.d/disabled/" 2>/dev/null || true
  done
  if ! nginx_test_stack 1; then
    nginx_test_stack 0 2>&1 | tail -15 || true
    log "Tip: fix sites in panel or restore configs from conf.d/disabled/"
    die "nginx config still invalid — run: dpanel nginx-reload after fixing sites"
  fi
  log "Panel nginx OK — disabled site vhosts moved to conf.d/disabled/"
fi

_nginx_running() {
  nginx_container_running || {
    stack_compose ps --format '{{.Service}} {{.State}}' 2>/dev/null | grep -E '^nginx running' >/dev/null
  }
}

if ! _nginx_running; then
  log "nginx is not running — starting stack..."
  stack_compose up -d
  sleep 3
fi

if ! _nginx_running; then
  log "nginx still not running — quarantining site vhosts and retrying..."
  mkdir -p "${STACK_ROOT}/infra/nginx/conf.d/disabled"
  for f in "${STACK_ROOT}"/infra/nginx/conf.d/*.conf; do
    [[ -f "$f" ]] || continue
    base="$(basename "$f")"
    [[ "$base" == "00-default-404.conf" || "$base" == "10-panel.conf" ]] && continue
    mv -f "$f" "${STACK_ROOT}/infra/nginx/conf.d/disabled/" 2>/dev/null || true
  done
  stack_compose up -d nginx 2>&1 || true
  sleep 3
fi

if ! _nginx_running; then
  log "nginx still not running. Last logs:"
  stack_compose logs nginx --tail 30 2>&1 || true
  die "nginx failed to start — run: dpanel site-remove <domain> or remove conf.d/*.conf (keep 00-default-404.conf and 10-panel.conf)"
fi

# nginx may have been recreated above — join site networks again before reload.
bash "${STACK_ROOT}/infra/scripts/site-network-ensure.sh" || log "Warning: site-network-ensure reported a problem"

if [[ "$MODE" != "panel-only" ]]; then
  nginx_reload_stack 2>/dev/null \
    || stack_compose exec -T nginx nginx -s reload 2>/dev/null \
    || stack_compose restart nginx 2>/dev/null \
    || true
  sleep 2
fi

if ss -tln 2>/dev/null | grep -qE ':80 |:8443 '; then
  log "nginx listening on port 80 / 8443"
else
  log "Warning: ports 80/8443 not visible on host — run: dpanel status && dpanel logs nginx"
fi

log "Done — panel: http://${PANEL_DOMAIN} (or http://$(hostname -I | awk '{print $1}'):8443)"
