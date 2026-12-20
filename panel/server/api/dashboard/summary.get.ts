import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { requireDashboard } from '../../utils/auth-guard'
import { filterBySite, isAdminRole } from '../../utils/permissions'
import { listApiKeys } from '../../utils/api-keys'
import { domainSlug, stackRoot } from '../../utils/stack'
import { isSitePendingDelete, isSiteSuspended, type SiteRecord } from '../../utils/sites'

export type DashboardSummary = {
  /** Every website, any runtime. */
  apps: number
  /** Websites serving traffic: a release is active, not suspended, not pending delete. */
  online: number
  databases: number
  apiKeys: number
}

async function readJsonArray<T>(path: string): Promise<T[]> {
  try {
    const raw = JSON.parse(await readFile(path, 'utf8')) as unknown
    return Array.isArray(raw) ? (raw as T[]) : []
  } catch {
    return []
  }
}

/** True when data/panel/site-runtime/<slug>.json has an active release. */
async function hasActiveRelease(runtimeDir: string, domain: string): Promise<boolean> {
  try {
    const raw = JSON.parse(await readFile(join(runtimeDir, `${domainSlug(domain)}.json`), 'utf8')) as unknown
    if (!raw || typeof raw !== 'object') return false
    const active = (raw as { activeRelease?: unknown }).activeRelease
    return typeof active === 'string' && active.length > 0
  } catch {
    return false
  }
}

/** Fast counts from panel JSON only — no docker exec / MariaDB. */
export default defineEventHandler(async (event): Promise<DashboardSummary> => {
  const principal = requireDashboard(event)

  const panelDir = join(stackRoot(), 'data', 'panel')
  const [allSites, allDatabases, allKeys] = await Promise.all([
    readJsonArray<SiteRecord>(join(panelDir, 'sites.json')),
    readJsonArray<{ name?: string; siteDomain?: string }>(join(panelDir, 'databases.json')),
    listApiKeys()
  ])
  // Users count only their own sites / databases / keys.
  const sites = filterBySite(principal, allSites, (s) => s.domain)
  const databases = filterBySite(principal, allDatabases, (d) => d.siteDomain, 'database')
  // API keys are owner / admin only.
  const keys = isAdminRole(principal.role) ? allKeys : []

  const runtimeDir = join(panelDir, 'site-runtime')
  const apps = sites.filter((s) => (s?.domain || '').trim())
  const live = await Promise.all(
    apps.map((s) =>
      isSitePendingDelete(s) || isSiteSuspended(s) ? Promise.resolve(false) : hasActiveRelease(runtimeDir, s.domain)
    )
  )

  return {
    apps: apps.length,
    online: live.filter(Boolean).length,
    databases: databases.filter((d) => (d?.name || '').trim()).length,
    apiKeys: keys.length
  }
})
