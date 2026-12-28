import { readSitesJson } from './cache-store'
import { containerLabels } from './container-label'
import { containerSiteDomain, visibleSites, type Principal } from './permissions'
import { nameSlugFor } from './runtime/names'
import type { ContainerStats, DashboardStats } from './stats-sampler'

export type ScopedStats = Omit<DashboardStats, 'containers'> & { containers: (ContainerStats & { label: string })[] }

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
export async function scopeStats(p: Principal, stats: DashboardStats): Promise<ScopedStats> {
  const allowed = visibleSites(p)
  const ns = await nsByDomain()
  const project = process.env.COMPOSE_PROJECT_NAME || 'dpanel'
  const labels = containerLabels(stats.containers.map((c) => c.name), ns, project)
  const withLabel = (c: ContainerStats) => ({ ...c, label: labels.get(c.name) ?? c.name })
  if (!allowed) return { ...stats, containers: stats.containers.map(withLabel) }
  return {
    ...stats,
    disk: { ...stats.disk, breakdown: [], scannedAt: null, scanning: false },
    containers: stats.containers
      .filter((c) => {
        const owner = containerSiteDomain(c.name, ns)
        return !!owner && allowed.has(owner)
      })
      .map(withLabel)
  }
}
