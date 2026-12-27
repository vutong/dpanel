#!/usr/bin/env bash
# Usage: repo-probe.sh access|detect <github_url> [branch]
#   env DPANEL_DEPLOY_KEY_FILE  0600 file with a deploy private key (optional; written by the panel)
#
# Create website, before the site exists: can dpanel read this repository, and (detect) which files
# decide the runtime (docs/runtimes/manifest.md §6). Tries HTTPS without credentials, then SSH with
# the deploy key — same order as site-git-sync.sh. Nothing is checked out and no repo code runs.
#
# stdout, one JSON line (tree / public / files values are base64):
#   {"access":"public|key|denied|unreachable|no-branch|empty|failed"[,"tree":"…","public":"…","files":{…}]}
set -euo pipefail

STACK_ROOT="${STACK_ROOT:-/opt/stack}"
# shellcheck source=_github.sh
source "${STACK_ROOT}/infra/scripts/_github.sh"

MODE="${1:-}"
URL="${2:-}"
BRANCH="${3:-}"
KEY_FILE="${DPANEL_DEPLOY_KEY_FILE:-}"
KNOWN_HOSTS="${STACK_ROOT}/infra/scripts/lib/github_known_hosts"
MAX_FILE_BYTES=262144

die() {
  printf '{"ok":false,"error":"%s"}\n' "$*" >&2
  exit 1
}
answer() {
  printf '{"access":"%s"}\n' "$1"
  exit 0
}

[[ "${MODE}" == access || "${MODE}" == detect ]] || die "Unknown mode"
[[ "${URL}" =~ ^https://github\.com/[^/[:space:]]+/[^/[:space:]]+$ ]] && github_owner_repo "${URL}" \
  || die "Repository URL must be https://github.com/owner/repo"
[[ "${GITHUB_OWNER}" =~ ^[A-Za-z0-9._-]+$ && "${GITHUB_REPO}" =~ ^[A-Za-z0-9._-]+$ ]] || die "Invalid repository name"
if [[ -n "${BRANCH}" ]] && { [[ ! "${BRANCH}" =~ ^[A-Za-z0-9._/-]{1,100}$ ]] || [[ "${BRANCH}" == -* || "${BRANCH}" == *..* ]]; }; then
  die "Invalid branch"
fi
REPO_LABEL="${GITHUB_OWNER}/${GITHUB_REPO}"

export LC_ALL=C GIT_TERMINAL_PROMPT=0 GIT_ASKPASS=/bin/false SSH_ASKPASS=/bin/false
export GIT_HTTP_LOW_SPEED_LIMIT=1000 GIT_HTTP_LOW_SPEED_TIME=20
unset GIT_SSH_COMMAND GIT_SSH

TMP_BASE="${TMPDIR:-/tmp}"
find "${TMP_BASE}" -maxdepth 1 -type d -name 'dpanel-git.*' -mmin +60 -exec rm -rf {} + 2>/dev/null || true
WORK_TMP="$(mktemp -d "${TMP_BASE}/dpanel-git.XXXXXX")"
trap 'rm -rf "${WORK_TMP}"' EXIT
trap 'exit 143' TERM HUP
trap 'exit 130' INT
ERR="${WORK_TMP}/err"
NETWORK_RE='timed out|connection refused|network is unreachable|could not resolve|failed to connect'

probe_remote() {
  timeout 30 git -c credential.helper= ls-remote "$1" HEAD >/dev/null 2>"${ERR}"
}

ACCESS=""
REMOTE="https://github.com/${REPO_LABEL}.git"
if probe_remote "${REMOTE}"; then
  ACCESS=public
elif [[ -z "${KEY_FILE}" ]]; then
  if grep -qiE "${NETWORK_RE}" "${ERR}"; then answer unreachable; fi
  answer denied
else
  [[ -f "${KNOWN_HOSTS}" ]] || die "github_known_hosts is missing - run: sudo dpanel update"
  GIT_SSH_COMMAND="$(github_ssh_command "${KEY_FILE}" "${KNOWN_HOSTS}")"
  export GIT_SSH_COMMAND
  REMOTE="git@github.com:${REPO_LABEL}.git"
  if probe_remote "${REMOTE}"; then
    ACCESS=key
  elif grep -qiE "${NETWORK_RE}" "${ERR}"; then
    # Port 22 blocked by the provider
    REMOTE="ssh://git@ssh.github.com:443/${REPO_LABEL}.git"
    if probe_remote "${REMOTE}"; then ACCESS=key; fi
  fi
  if [[ -z "${ACCESS}" ]]; then
    if grep -qiE 'permission denied|repository not found' "${ERR}"; then answer denied; fi
    answer unreachable
  fi
fi

[[ "${MODE}" == detect ]] || answer "${ACCESS}"

# Newest commit without file contents; the few files needed are fetched on demand by git show.
REPO="${WORK_TMP}/repo"
CLONE=(clone -q --bare --depth 1 --filter=blob:none --no-tags)
if [[ -n "${BRANCH}" ]]; then CLONE+=(--branch "${BRANCH}"); fi
if ! timeout 60 git -c credential.helper= "${CLONE[@]}" -- "${REMOTE}" "${REPO}" 2>"${ERR}"; then
  if grep -qiE 'remote branch .* not found' "${ERR}"; then answer no-branch; fi
  answer failed
fi
git -C "${REPO}" rev-parse -q --verify 'HEAD^{commit}' >/dev/null || answer empty

b64() { base64 | tr -d '\r\n'; }

TREE="${WORK_TMP}/tree"
git -C "${REPO}" ls-tree HEAD >"${TREE}"
FILES=""
for name in dpanel.yml Dockerfile package.json; do
  grep -qE "^100[0-9]+ blob [0-9a-f]+[[:space:]]${name//./\\.}\$" "${TREE}" || continue
  timeout 30 git -C "${REPO}" -c credential.helper= show "HEAD:${name}" >"${WORK_TMP}/file" 2>/dev/null || answer failed
  [[ "$(wc -c <"${WORK_TMP}/file")" -le "${MAX_FILE_BYTES}" ]] || continue
  FILES+="${FILES:+,}\"${name}\":\"$(b64 <"${WORK_TMP}/file")\""
done
printf '{"access":"%s","tree":"%s","public":"%s","files":{%s}}\n' \
  "${ACCESS}" "$(b64 <"${TREE}")" "$(git -C "${REPO}" ls-tree HEAD public/ | b64)" "${FILES}"
