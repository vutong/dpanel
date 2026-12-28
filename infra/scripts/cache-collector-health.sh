#!/usr/bin/env bash
# Healthcheck for the cache-collector service: its loop touched the heartbeat file recently.
set -euo pipefail

HEARTBEAT_FILE="${STACK_ROOT:-/opt/stack}/data/panel/cache/.collector-heartbeat"
MAX_AGE_SEC="${DPANEL_COLLECTOR_HEALTH_MAX_AGE_SEC:-600}"

[[ -f "$HEARTBEAT_FILE" ]] || exit 1
age=$(($(date +%s) - $(stat -c %Y "$HEARTBEAT_FILE")))
((age <= MAX_AGE_SEC))
