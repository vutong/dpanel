#!/usr/bin/env bash
# Usage: site-git-sync.sh <domain> [commit]
#   env GITHUB_TOKEN       private repo token (from the panel form; never stored, never printed)
#   env DPANEL_GIT_BRANCH  branch to deploy (empty = repository default branch)
#
# Step 1 of docs/runtimes/deploy.md §2: clone on first deploy, then fetch + checkout the newest
# commit of the branch (or the given commit). Untracked files (uploads, .releases/) are kept.
set -euo pipefail

STACK_ROOT="${STACK_ROOT:-/opt/stack}"
# shellcheck source=_helpers.sh
source "${STACK_ROOT}/infra/scripts/_helpers.sh"
# shellcheck source=_github.sh
source "${STACK_ROOT}/infra/scripts/_github.sh"
ensure_python3 >/dev/null || { echo "[dpanel] python3 required" >&2; exit 2; }

DOMAIN="${1:-}"
REF="${2:-}"
BRANCH="${DPANEL_GIT_BRANCH:-}"
[[ "${DOMAIN}" =~ ${RT_DOMAIN_RE} ]] || { echo "[dpanel] Invalid domain" >&2; exit 2; }
if [[ -n "${REF}" && ! "${REF}" =~ ^[0-9a-f]{7,40}$ ]]; then
  echo "[dpanel] Invalid commit" >&2
  exit 2
fi
if [[ -n "${BRANCH}" ]] && { [[ ! "${BRANCH}" =~ ^[A-Za-z0-9._/-]{1,100}$ ]] || [[ "${BRANCH}" == -* || "${BRANCH}" == *..* ]]; }; then
  echo "[dpanel] Invalid branch" >&2
  exit 2
fi

APP_DIR="${STACK_ROOT}/apps/${DOMAIN}"
GITHUB_URL="$("${PYBIN}" -c "
import json, sys
for s in json.load(open(sys.argv[1])):
    if s.get('domain') == sys.argv[2]:
        print(s.get('githubUrl') or '')
" "${STACK_ROOT}/data/panel/sites.json" "${DOMAIN}")"
[[ "${GITHUB_URL}" =~ ^https://github\.com/[^/[:space:]]+/[^/[:space:]]+$ ]] || { github_log "ERROR: site has no GitHub repository"; exit 1; }
export GITHUB_URL GITHUB_TOKEN="${GITHUB_TOKEN:-}"
export GIT_TERMINAL_PROMPT=0
export GIT_HTTP_LOW_SPEED_LIMIT="${GIT_HTTP_LOW_SPEED_LIMIT:-1000}"
export GIT_HTTP_LOW_SPEED_TIME="${GIT_HTTP_LOW_SPEED_TIME:-60}"

# git with the token from the environment only (helper reads $GITHUB_TOKEN at call time).
git_auth() {
  if [[ -n "${GITHUB_TOKEN}" ]]; then
    github_git_in "${APP_DIR}" -c credential.helper= \
      -c "credential.helper=!f() { echo username=x-access-token; echo password=\${GITHUB_TOKEN}; }; f" \
      -C "${APP_DIR}" "$@"
  else
    github_git_in "${APP_DIR}" -C "${APP_DIR}" "$@"
  fi
}

if [[ ! -d "${APP_DIR}/.git" ]]; then
  if [[ -d "${APP_DIR}" ]] && [[ -n "$(ls -A "${APP_DIR}" 2>/dev/null | grep -v '^\.gitkeep$' || true)" ]]; then
    github_log "ERROR: apps/${DOMAIN} has files but no git repository — empty it (File manager) or remove the repository URL"
    exit 1
  fi
  github_preflight || exit 1
  github_clone_into "${APP_DIR}" "${GITHUB_URL}" || exit 1
fi

# Never keep a token in .git/config (old versions stored it in the remote URL / helper).
github_git_in "${APP_DIR}" -C "${APP_DIR}" remote set-url origin "${GITHUB_URL}"
github_git_in "${APP_DIR}" -C "${APP_DIR}" config --local --unset-all credential.helper 2>/dev/null || true
mkdir -p "${APP_DIR}/.git/info"
grep -qxF '/.releases/' "${APP_DIR}/.git/info/exclude" 2>/dev/null || echo '/.releases/' >>"${APP_DIR}/.git/info/exclude"

if [[ -z "${BRANCH}" ]]; then
  BRANCH="$(git_auth ls-remote --symref origin HEAD 2>/dev/null | awk '/^ref:/ {sub("refs/heads/", "", $2); print $2; exit}')"
  [[ -n "${BRANCH}" ]] || { github_log "ERROR: cannot read the default branch (repository access?)"; exit 1; }
  github_log "Default branch: ${BRANCH}"
fi

github_log "git fetch origin ${BRANCH}"
if ! git_auth fetch --prune --depth 50 origin "+refs/heads/${BRANCH}:refs/remotes/origin/${BRANCH}" 2>&1 | github_stream_redact; then
  github_log "ERROR: git fetch failed — check the branch name and repository access (token)"
  exit 1
fi

TARGET="origin/${BRANCH}"
if [[ -n "${REF}" ]]; then
  if ! github_git_in "${APP_DIR}" -C "${APP_DIR}" cat-file -e "${REF}^{commit}" 2>/dev/null; then
    github_log "git fetch commit ${REF}"
    git_auth fetch --depth 50 origin "${REF}" 2>&1 | github_stream_redact || true
  fi
  github_git_in "${APP_DIR}" -C "${APP_DIR}" cat-file -e "${REF}^{commit}" 2>/dev/null \
    || { github_log "ERROR: commit ${REF} not found in the repository"; exit 1; }
  TARGET="${REF}"
fi

if ! github_git_in "${APP_DIR}" -C "${APP_DIR}" checkout --force --detach "${TARGET}" 2>&1 | github_stream_redact; then
  github_log "ERROR: git checkout ${TARGET} failed (disk full or file permissions?)"
  exit 1
fi
github_log "Checked out $(github_git_in "${APP_DIR}" -C "${APP_DIR}" log -1 --format='%h %s' | head -c 200)"
