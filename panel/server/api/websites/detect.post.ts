import { readBody } from 'h3'
import { requireAuth } from '../../utils/auth-guard'
import { normalizeBranch, normalizeGithubUrl } from '../../utils/sites'
import { detectRuntime, type DetectResult } from '../../utils/runtime/detect'

/**
 * Suggest a runtime for the Create form (manifest.md §6) by reading a few files of the GitHub
 * repository through the GitHub API. Body { githubUrl, branch?, githubToken? }.
 * The token is only sent to api.github.com for this request — never stored or logged.
 */
const MAX_FILE_BYTES = 256 * 1024

type GithubEntry = { name?: unknown; type?: unknown }

function ownerRepo(url: string): { owner: string; repo: string } {
  const m = /^https:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?$/.exec(url)
  if (!m) throw createError({ statusCode: 400, statusMessage: 'Repository URL must be https://github.com/owner/repo' })
  return { owner: m[1]!, repo: m[2]! }
}

export default defineEventHandler(async (event): Promise<DetectResult & { ok: true; files: string[] }> => {
  requireAuth(event)
  const body = await readBody<{ githubUrl?: string; branch?: string; githubToken?: string }>(event).catch(() => ({}))
  const url = normalizeGithubUrl(String(body?.githubUrl || ''))
  const branch = normalizeBranch(body?.branch)
  const token = String(body?.githubToken || '').trim()
  const { owner, repo } = ownerRepo(url)
  const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents`
  const ref = branch ? `?ref=${encodeURIComponent(branch)}` : ''
  const headers: Record<string, string> = { 'User-Agent': 'dpanel', 'X-GitHub-Api-Version': '2022-11-28' }
  if (token) headers.Authorization = `Bearer ${token}`

  async function list(path: string): Promise<string[]> {
    const res = await fetch(`${base}${path ? `/${path}` : ''}${ref}`, {
      headers: { ...headers, Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(10_000)
    })
    if (res.status === 404) {
      if (!path) {
        throw createError({ statusCode: 404, statusMessage: 'Repository or branch not found (private repo needs a token)' })
      }
      return []
    }
    if (!res.ok) throw createError({ statusCode: 502, statusMessage: `GitHub API answered ${res.status}` })
    const data = (await res.json()) as unknown
    return Array.isArray(data)
      ? (data as GithubEntry[]).filter((e) => typeof e.name === 'string').map((e) => `${e.type === 'dir' ? 'dir:' : ''}${String(e.name)}`)
      : []
  }

  async function file(path: string): Promise<string | null> {
    const res = await fetch(`${base}/${path}${ref}`, {
      headers: { ...headers, Accept: 'application/vnd.github.raw' },
      signal: AbortSignal.timeout(10_000)
    })
    if (!res.ok) return null
    const text = await res.text()
    return text.length > MAX_FILE_BYTES ? null : text
  }

  const root = await list('')
  const has = (n: string) => root.includes(n)
  const manifest = has('dpanel.yml') ? await file('dpanel.yml') : null
  const manifestRuntime = manifest ? (/^runtime:\s*([a-z]+)\s*(?:#.*)?$/m.exec(manifest)?.[1] ?? null) : null
  const publicDir = has('dir:public') ? await list('public') : []

  const result = detectRuntime({
    hasManifest: manifest !== null,
    manifestRuntime,
    dockerfile: has('Dockerfile') ? ((await file('Dockerfile')) ?? '') : null,
    packageJson: has('package.json') ? await file('package.json') : null,
    hasComposerJson: has('composer.json'),
    hasIndexPhp: has('index.php') || has('wp-config.php') || has('wp-config-sample.php'),
    hasPublicIndexPhp: publicDir.includes('index.php'),
    hasIndexHtml: has('index.html')
  })
  return { ok: true, ...result, files: root.slice(0, 50) }
})
