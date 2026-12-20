#!/usr/bin/env bash
# Usage: site-git-sync.sh <domain> [commit]
#   env DPANEL_GIT_BRANCH  branch to deploy (empty = repository default branch)
#   env DPANEL_GIT_DIR     runtime switch only: data/panel/site-runtime/<slug>/switch-src
#
# Step 1 of docs/runtimes/deploy.md §2: first deploy makes the git checkout, later deploys fetch +
# checkout the newest commit of the branch (or the given commit). Untracked files (uploads,
# .releases/) are kept.
#
# Access (no GitHub token is used or stored):
#   - public repository  → HTTPS without credentials
#   - private repository → SSH with the site's read-only deploy key (settings.json, encrypted;
#     decrypted by lib/site-secrets.mjs into a 0600 temp file removed on exit) and GitHub's
#     pinned host key (lib/github_known_hosts). Port 22 blocked → ssh.github.com:443.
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
# Runtime switch: fetch into a staging checkout first, so the new configuration is checked before
# anything of the running site is removed (site-runtime-switch.sh moves it into apps/<domain>).
# Only this one path is accepted.
if [[ -n "${DPANEL_GIT_DIR:-}" ]]; then
  [[ "${DPANEL_GIT_DIR}" == "${STACK_ROOT}/data/panel/site-runtime/$(site_slug "${DOMAIN}")/switch-src" ]] \
    || { echo "[dpanel] Invalid checkout directory" >&2; exit 2; }
  APP_DIR="${DPANEL_GIT_DIR}"
fi
GITHUB_URL="$("${PYBIN}" -c "
import json, sys
for s in json.load(open(sys.argv[1])):
    if s.get('domain') == sys.argv[2]:
        print(s.get('githubUrl') or '')
" "${STACK_ROOT}/data/panel/sites.json" "${DOMAIN}")"
[[ "${GITHUB_URL}" =~ ^https://github\.com/[^/[:space:]]+/[^/[:space:]]+$ ]] || { github_log "ERROR: site has no GitHub repository"; exit 1; }
github_owner_repo "${GITHUB_URL}" || { github_log "ERROR: cannot read owner/repo from ${GITHUB_URL}"; exit 1; }
[[ "${GITHUB_OWNER}" =~ ^[A-Za-z0-9._-]+$ && "${GITHUB_REPO}" =~ ^[A-Za-z0-9._-]+$ ]] \
  || { github_log "ERROR: invalid repository name"; exit 1; }
REPO_LABEL="${GITHUB_OWNER}/${GITHUB_REPO}"
HTTPS_REMOTE="https://github.com/${REPO_LABEL}.git"
SSH_REMOTE="git@github.com:${REPO_LABEL}.git"
SSH443_REMOTE="ssh://git@ssh.github.com:443/${REPO_LABEL}.git"
KNOWN_HOSTS="${STACK_ROOT}/infra/scripts/lib/github_known_hosts"

export GIT_TERMINAL_PROMPT=0
export GIT_ASKPASS=/bin/false
export SSH_ASKPASS=/bin/false
export GIT_HTTP_LOW_SPEED_LIMIT="${GIT_HTTP_LOW_SPEED_LIMIT:-1000}"
export GIT_HTTP_LOW_SPEED_TIME="${GIT_HTTP_LOW_SPEED_TIME:-60}"
unset GIT_SSH_COMMAND GIT_SSH

# Temp dir holds the decrypted deploy key for this run only. Runs killed hard (SIGKILL, container
# stop) cannot clean up, so older dpanel-git.* dirs are removed first.
TMP_BASE="${TMPDIR:-/tmp}"
find "${TMP_BASE}" -maxdepth 1 -type d -name 'dpanel-git.*' -mmin +60 -exec rm -rf {} + 2>/dev/null || true
WORK_TMP="$(mktemp -d "${TMP_BASE}/dpanel-git.XXXXXX")"
chmod 700 "${WORK_TMP}"
trap 'rm -rf "${WORK_TMP}"' EXIT
trap 'rm -rf "${WORK_TMP}"; exit 143' TERM HUP
trap 'rm -rf "${WORK_TMP}"; exit 130' INT
KEY_FILE="${WORK_TMP}/deploy_key"
PROBE_ERR="${WORK_TMP}/probe.err"

# ls-remote HEAD of a remote; output on stdout, errors in PROBE_ERR.
probe_remote() {
  timeout 90 git -c credential.helper= ls-remote --symref "$1" HEAD 2>"${PROBE_ERR}"
}

REMOTE=""
HEAD_INFO=""
if HEAD_INFO="$(probe_remote "${HTTPS_REMOTE}")"; then
  REMOTE="${HTTPS_REMOTE}"
  github_log "Repository ${REPO_LABEL} is public — fetching over HTTPS"
else
  github_log "Repository ${REPO_LABEL} is private (or not found) — using the site's deploy key"
  if ! rt_secrets deploy-key "${DOMAIN}" "${KEY_FILE}" 2>"${WORK_TMP}/key.err"; then
    sed 's/^/[dpanel] /' "${WORK_TMP}/key.err" | head -5 || true
    github_log "ERROR: this site has no deploy key — open the site → Integrations → Deploy key"
    exit 1
  fi
  [[ -f "${KNOWN_HOSTS}" ]] || { github_log "ERROR: ${KNOWN_HOSTS} missing — run: sudo dpanel update"; exit 1; }
  export GIT_SSH_COMMAND="ssh -F /dev/null -i '${KEY_FILE}' -o IdentitiesOnly=yes -o BatchMode=yes \
-o StrictHostKeyChecking=yes -o UserKnownHostsFile='${KNOWN_HOSTS}' -o GlobalKnownHostsFile=/dev/null \
-o HostKeyAlgorithms=ssh-ed25519 -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=4"

  if HEAD_INFO="$(probe_remote "${SSH_REMOTE}")"; then
    REMOTE="${SSH_REMOTE}"
  elif grep -qiE 'connection timed out|connection refused|network is unreachable|operation timed out' "${PROBE_ERR}" \
    && HEAD_INFO="$(probe_remote "${SSH443_REMOTE}")"; then
    REMOTE="${SSH443_REMOTE}"
    github_log "Port 22 is blocked — using ssh.github.com:443"
  else
    sed 's/^/[git] /' "${PROBE_ERR}" | head -20 || true
    if grep -qiE 'permission denied \(publickey\)|repository not found|could not read from remote' "${PROBE_ERR}"; then
      github_log "ERROR: GitHub refused the deploy key for ${REPO_LABEL}. Copy the public key from the site → Integrations → Deploy key, add it on GitHub → ${REPO_LABEL} → Settings → Deploy keys (leave write access off), check the repository URL, then Deploy again."
    elif grep -qiE 'host key verification failed|remote host identification has changed' "${PROBE_ERR}"; then
      github_log "ERROR: github.com host key does not match ${KNOWN_HOSTS} — compare with GitHub's published SSH key fingerprints, update the file (sudo dpanel update), then Deploy again."
    else
      github_log "ERROR: cannot reach ${REPO_LABEL} over SSH — see the lines above"
    fi
    exit 1
  fi
  github_log "Deploy key accepted by GitHub"
fi

if [[ ! -d "${APP_DIR}/.git" ]]; then
  # Only .gitkeep and empty folders (e.g. public/ made by older site-create.sh) count as empty.
  if [[ -d "${APP_DIR}" ]] && [[ -n "$(find "${APP_DIR}" -mindepth 1 ! -type d ! -path "${APP_DIR}/.gitkeep" -print -quit 2>/dev/null)" ]]; then
    github_log "ERROR: apps/${DOMAIN} has files but no git repository — empty it (File manager) or remove the repository URL"
    exit 1
  fi
  mkdir -p "${APP_DIR}"
  rm -f "${APP_DIR}/.gitkeep"
  find "${APP_DIR}" -mindepth 1 -depth -type d -empty -delete 2>/dev/null || true
  github_git_in "${APP_DIR}" -c init.defaultBranch=main init -q "${APP_DIR}"
  github_git_in "${APP_DIR}" -C "${APP_DIR}" remote add origin "${REMOTE}"
  github_log "New checkout in apps/${DOMAIN}"
fi

# Remote never carries credentials (old versions stored a token in the URL / helper).
github_git_in "${APP_DIR}" -C "${APP_DIR}" remote set-url origin "${REMOTE}"
github_git_in "${APP_DIR}" -C "${APP_DIR}" config --local --unset-all credential.helper 2>/dev/null || true
mkdir -p "${APP_DIR}/.git/info"
grep -qxF '/.releases/' "${APP_DIR}/.git/info/exclude" 2>/dev/null || echo '/.releases/' >>"${APP_DIR}/.git/info/exclude"

if [[ -z "${BRANCH}" ]]; then
  BRANCH="$(printf '%s\n' "${HEAD_INFO}" | awk '/^ref:/ {sub("refs/heads/", "", $2); print $2; exit}')"
  [[ -n "${BRANCH}" ]] || { github_log "ERROR: cannot read the default branch of ${REPO_LABEL} (empty repository?)"; exit 1; }
  github_log "Default branch: ${BRANCH}"
fi

# Only the newest commit is needed (rollback uses kept images, not git history).
github_log "git fetch origin ${BRANCH}"
if ! github_fetch "${APP_DIR}" --prune --depth 1 origin "+refs/heads/${BRANCH}:refs/remotes/origin/${BRANCH}"; then
  github_log "ERROR: git fetch failed — check the branch name (and the deploy key for a private repository)"
  exit 1
fi

TARGET="origin/${BRANCH}"
if [[ -n "${REF}" ]]; then
  if ! github_git_in "${APP_DIR}" -C "${APP_DIR}" cat-file -e "${REF}^{commit}" 2>/dev/null; then
    github_log "git fetch commit ${REF}"
    github_fetch "${APP_DIR}" --depth 1 origin "${REF}" || true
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
