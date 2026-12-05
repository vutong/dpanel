/** owner/repo of https://github.com/owner/repo (null for other URLs). */
export function githubOwnerRepo(url: string | null | undefined): { owner: string; repo: string } | null {
  const m = /^https:\/\/github\.com\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec((url || '').trim())
  return m ? { owner: m[1]!, repo: m[2]! } : null
}

/** GitHub page where a deploy key is added (repository → Settings → Deploy keys → Add). */
export function githubDeployKeyAddUrl(url: string | null | undefined): string | null {
  const or = githubOwnerRepo(url)
  return or ? `https://github.com/${or.owner}/${or.repo}/settings/keys/new` : null
}
