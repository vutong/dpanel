import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { stackRoot } from './stack'
import { writeRegistryAtomic } from './cache-store'
import { getRuntimeInfo, type RuntimeId } from '../../utils/runtimes'

export type SiteRuntime = RuntimeId

export type SiteRecord = {
  domain: string
  /** SiteRuntime for valid records; kept as string so an unknown value does not break the list. */
  runtime: string
  githubUrl?: string
  /** Git branch to deploy; empty = repository default branch. */
  branch?: string
  createdAt?: string
  /** ISO UTC — set when soft-deleted; purge after 24h */
  pendingDeleteAt?: string | null
  /** ISO UTC — suspended (offline, no CPU/RAM); reversible, no purge */
  suspendedAt?: string | null
}

export const SITE_PENDING_DELETE_HOURS = Math.max(
  1,
  Number(process.env.SITE_PENDING_DELETE_HOURS) || 24
)

export function pendingDeleteExpiresAt(pendingDeleteAt: string): string {
  const t = Date.parse(pendingDeleteAt)
  if (Number.isNaN(t)) return pendingDeleteAt
  return new Date(t + SITE_PENDING_DELETE_HOURS * 60 * 60 * 1000).toISOString()
}

export function isSitePendingDelete(site: SiteRecord): boolean {
  return !!(site.pendingDeleteAt || '').trim()
}

export function isSiteSuspended(site: SiteRecord): boolean {
  return !!(site.suspendedAt || '').trim()
}

export function assertSiteNotPending(site: SiteRecord): void {
  if (isSitePendingDelete(site)) {
    throw createError({
      statusCode: 409,
      statusMessage: 'Site is pending delete — Restore it first, or wait for permanent removal'
    })
  }
}

export function assertSiteNotSuspended(site: SiteRecord): void {
  if (isSiteSuspended(site)) {
    throw createError({
      statusCode: 409,
      statusMessage: 'Site is suspended — Unsuspend it first'
    })
  }
}

/** Block mutating ops while pending delete or suspended. */
export function assertSiteActive(site: SiteRecord): void {
  assertSiteNotPending(site)
  assertSiteNotSuspended(site)
}

export function withPendingMeta<T extends SiteRecord>(site: T) {
  const pending = (site.pendingDeleteAt || '').trim() || null
  const suspended = (site.suspendedAt || '').trim() || null
  return {
    ...site,
    pendingDeleteAt: pending,
    pendingDeleteExpiresAt: pending ? pendingDeleteExpiresAt(pending) : null,
    suspendedAt: suspended
  }
}

const DOMAIN_RE = /^[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?$/
const BRANCH_RE = /^(?!.*\.\.)(?!.*\/\/)(?!\/)(?!.*\/$)[A-Za-z0-9._/-]{1,100}$/

/** Empty → '' (default branch). Rejects names git would refuse or that look like options. */
export function normalizeBranch(raw: string | undefined | null): string {
  const b = String(raw || '').trim()
  if (!b) return ''
  if (!BRANCH_RE.test(b) || b.startsWith('-') || b.endsWith('.lock')) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid branch name' })
  }
  return b
}

const GITHUB_URL_RE = /^https:\/\/github\.com\/[^/\s]+\/[^/\s]+?(?:\.git)?\/?$/i

export function normalizeSiteDomain(raw: string): string {
  const domain = raw.trim().toLowerCase()
  if (!domain || !DOMAIN_RE.test(domain)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid domain' })
  }
  return domain
}

export function normalizeGithubUrl(raw: string): string {
  const url = raw.trim().replace(/\/+$/, '')
  if (!url || !GITHUB_URL_RE.test(url)) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Repository URL must be https://github.com/owner/repo'
    })
  }
  return url.endsWith('.git') ? url : `${url}.git`
}

function sitesPath() {
  return join(stackRoot(), 'data/panel', 'sites.json')
}

export async function readSitesRegistry(): Promise<SiteRecord[]> {
  try {
    const sites = JSON.parse(await readFile(sitesPath(), 'utf8')) as SiteRecord[]
    return Array.isArray(sites) ? sites : []
  } catch {
    throw createError({ statusCode: 500, statusMessage: 'sites.json not found' })
  }
}

export async function getSite(domain: string): Promise<SiteRecord> {
  const normalized = normalizeSiteDomain(domain)
  const site = (await readSitesRegistry()).find((s) => (s.domain || '').toLowerCase() === normalized)
  if (!site?.domain) {
    throw createError({ statusCode: 404, statusMessage: 'Site not found' })
  }
  return site
}

/** Error text for a record whose runtime is not a known RuntimeId (architecture.md §3.1). */
export function siteRuntimeProblem(site: SiteRecord): string | null {
  return getRuntimeInfo(site.runtime) ? null : `Unknown runtime "${site.runtime}" — delete and recreate this site`
}

/** Features that need nginx to serve the site (routing / public domains): every known runtime. */
export async function assertSiteHasHttpService(domain: string): Promise<SiteRecord> {
  const site = await getSite(domain)
  const problem = siteRuntimeProblem(site)
  if (problem) throw createError({ statusCode: 400, statusMessage: problem })
  return site
}

/** Features that need containers (resources, container logs): every runtime except static. */
export async function assertSiteHasContainers(domain: string): Promise<SiteRecord> {
  const site = await assertSiteHasHttpService(domain)
  if (!getRuntimeInfo(site.runtime)?.hasContainers) {
    throw createError({ statusCode: 400, statusMessage: 'This site has no containers (static runtime)' })
  }
  return site
}

export async function updateSiteSource(
  domain: string,
  input: { githubUrl?: string; branch?: string }
): Promise<SiteRecord> {
  const normalized = normalizeSiteDomain(domain)
  const sites = await readSitesRegistry()
  const idx = sites.findIndex((s) => (s.domain || '').toLowerCase() === normalized)
  if (idx < 0) throw createError({ statusCode: 404, statusMessage: 'Site not found' })
  const next: SiteRecord = { ...sites[idx]! }
  if (input.githubUrl !== undefined) next.githubUrl = normalizeGithubUrl(input.githubUrl)
  if (input.branch !== undefined) {
    const b = normalizeBranch(input.branch)
    if (b) next.branch = b
    else delete next.branch
  }
  sites[idx] = next
  await writeRegistryAtomic(sitesPath(), sites)
  return next
}
