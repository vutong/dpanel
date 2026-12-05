#!/usr/bin/env bash
# GitHub helpers for site-git-sync.sh (source it — do not execute).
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

# Git 2.35+ refuses repos owned by another user (panel root vs PHP www-data) without safe.directory.
github_git_in() {
  local app_dir="$1"
  shift
  git -c "safe.directory=${app_dir}" -c credential.helper= "$@"
}
