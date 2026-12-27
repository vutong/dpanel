#!/usr/bin/env bash
# GitHub helpers for site-git-sync.sh and repo-probe.sh (source it — do not execute).
# No GitHub token is used anywhere: public repositories are read over HTTPS without credentials,
# private ones over SSH with the site's read-only deploy key (docs/runtimes/deploy.md §1).

# Timestamped line for the deploy log (stdout → log file).
github_log() {
  echo "[dpanel] $(date '+%Y-%m-%d %H:%M:%S') $*"
}

# Stream git output into the panel log. Strips any user:password@ from URLs, just in case.
github_stream_redact() {
  while IFS= read -r line || [[ -n "$line" ]]; do
    printf '%s\n' "$line" | sed -E 's#(https?://)[^/@[:space:]]+@#\1***@#g'
  done
}

# Sets GITHUB_OWNER / GITHUB_REPO from https://github.com/owner/repo (or git@github.com:owner/repo).
github_owner_repo() {
  local url="${1:-${GITHUB_URL:-}}"
  if [[ "$url" =~ github\.com[:/]([^/]+)/([^/#?]+) ]]; then
    GITHUB_OWNER="${BASH_REMATCH[1]}"
    GITHUB_REPO="${BASH_REMATCH[2]%.git}"
    return 0
  fi
  return 1
}

# git fetch with a time limit and a heartbeat line every 15 s (elapsed time + size of .git), so a
# big first fetch does not look frozen in the panel log. Per-percent progress lines are dropped.
#   github_fetch <app_dir> <git fetch args…>
# env DPANEL_GIT_TIMEOUT_SEC (default 1200).
github_fetch() {
  local app_dir="$1"
  shift
  local limit="${DPANEL_GIT_TIMEOUT_SEC:-1200}" pid waited=0 tick=0 rc=0 size
  (
    set -o pipefail
    timeout "${limit}" git -c "safe.directory=${app_dir}" -c credential.helper= -C "${app_dir}" \
      fetch --progress "$@" 2>&1 \
      | tr '\r' '\n' \
      | sed -E '/(objects|deltas): +[0-9]+%/{/done\.?$/!d}' \
      | github_stream_redact
  ) &
  pid=$!
  while kill -0 "${pid}" 2>/dev/null; do
    sleep 1
    waited=$((waited + 1))
    tick=$((tick + 1))
    if [[ "${tick}" -ge 15 ]]; then
      tick=0
      size="$(du -sh "${app_dir}/.git" 2>/dev/null | cut -f1 || true)"
      github_log "still fetching… ${waited}s${size:+, ${size} downloaded}"
    fi
  done
  wait "${pid}" || rc=$?
  if [[ "${rc}" -eq 124 ]]; then
    github_log "ERROR: git fetch took longer than $((limit / 60)) minutes"
  fi
  return "${rc}"
}

# Git 2.35+ refuses repos owned by another user (panel root vs PHP www-data) without safe.directory.
github_git_in() {
  local app_dir="$1"
  shift
  git -c "safe.directory=${app_dir}" -c credential.helper= "$@"
}

# GIT_SSH_COMMAND value: only this deploy key, only GitHub's pinned host key.
#   github_ssh_command <key_file> <known_hosts>
github_ssh_command() {
  printf '%s' "ssh -F /dev/null -i '$1' -o IdentitiesOnly=yes -o BatchMode=yes" \
    " -o StrictHostKeyChecking=yes -o UserKnownHostsFile='$2' -o GlobalKnownHostsFile=/dev/null" \
    " -o HostKeyAlgorithms=ssh-ed25519 -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=4"
}
