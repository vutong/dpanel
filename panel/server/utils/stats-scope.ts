import { readSitesJson } from './cache-store'
import { containerSiteDomain, visibleSites, type Principal } from './permissions'
import { nameSlugFor } from './runtime/names'
import type { DashboardStats } from './stats-sampler'

const SITES_TTL_MS = 10_000
let nsCache: { at: number; value: Record<string, string> } | null = null

async function nsByDomain(): Promise<Record<string, string>> {
  if (nsCache && Date.now() - nsCache.at < SITES_TTL_MS) return nsCache.value
  const sites = (await readSitesJson<{ domain?: string }[]>()) || []
  const value: Record<string, string> = {}
  for (const s of Array.isArray(sites) ? sites : []) {
    const d = String(s?.domain || '').trim().toLowerCase()
    if (d) value[d] = nameSlugFor(d)
  }
  nsCache = { at: Date.now(), value }
  return value
}

/** Users see host totals + the containers of their own sites only (no stack containers, no folder sizes). */
export async function scopeStats(p: Principal, stats: DashboardStats): Promise<DashboardStats> {
  const allowed = visibleSites(p)
  if (!allowed) return stats
  const ns = await nsByDomain()
  return {
    ...stats,
    disk: { ...stats.disk, breakdown: [], scannedAt: null },
    containers: stats.containers.filter((c) => {
      const owner = containerSiteDomain(c.name, ns)
      return !!owner && allowed.has(owner)
    })
  }
}
