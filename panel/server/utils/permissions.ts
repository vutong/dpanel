/**
 * Panel roles and per-site permissions (pure — unit-tested, no fs).
 *
 * owner  — data/panel/auth.json (created by install.sh). Everything; cannot be changed by others.
 * admin  — data/panel/users.json. Everything except changing the owner.
 * user   — data/panel/users.json. Only the sites listed in `sites`, with the permissions given there.
 */

export type PanelRole = 'owner' | 'admin' | 'user'

export const SITE_PERMS = ['view', 'deploy', 'config', 'files', 'database', 'delete'] as const
export type SitePerm = (typeof SITE_PERMS)[number]

export type SitePermMap = Record<string, SitePerm[]>

export type Principal = {
  /** 'owner' or users.json id. */
  uid: string
  email: string
  role: PanelRole
  /** Only for role 'user'. */
  sites: SitePermMap
  /** Role 'user' only: may open the dashboard (owner / admin always). */
  dashboard?: boolean
}

export function isSitePerm(v: unknown): v is SitePerm {
  return typeof v === 'string' && (SITE_PERMS as readonly string[]).includes(v)
}

export function isAdminRole(role: PanelRole): boolean {
  return role === 'owner' || role === 'admin'
}

/** Dashboard (summary, Docker stats): owner / admin, or a user given the Dashboard permission. */
export function canDashboard(p: Principal): boolean {
  return isAdminRole(p.role) || p.dashboard === true
}

/** Normalize a permission map: lowercase domains, known perms only, `view` implied by any other. */
export function normalizeSitePerms(input: unknown): SitePermMap {
  const out: SitePermMap = {}
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out
  for (const [rawDomain, rawPerms] of Object.entries(input as Record<string, unknown>)) {
    const domain = String(rawDomain || '').trim().toLowerCase()
    if (!/^[a-z0-9.-]{1,253}$/.test(domain)) continue
    const list = Array.isArray(rawPerms) ? rawPerms.filter(isSitePerm) : []
    if (!list.length) continue
    const set = new Set<SitePerm>(list)
    set.add('view')
    out[domain] = SITE_PERMS.filter((p) => set.has(p))
  }
  return out
}

export function canSite(p: Principal, domain: string, perm: SitePerm): boolean {
  if (isAdminRole(p.role)) return true
  const perms = p.sites[String(domain || '').trim().toLowerCase()]
  return Array.isArray(perms) && perms.includes(perm)
}

/** Domains the principal may see (null = all). */
export function visibleSites(p: Principal, perm: SitePerm = 'view'): Set<string> | null {
  if (isAdminRole(p.role)) return null
  return new Set(Object.keys(p.sites).filter((d) => p.sites[d]?.includes(perm)))
}

/** Filter a list by site domain; admins see everything. */
export function filterBySite<T>(p: Principal, items: T[], domainOf: (item: T) => string | undefined | null, perm: SitePerm = 'view'): T[] {
  const allowed = visibleSites(p, perm)
  if (!allowed) return items
  return items.filter((item) => {
    const d = String(domainOf(item) || '').trim().toLowerCase()
    return !!d && allowed.has(d)
  })
}

/**
 * Site that owns a container `dpsite-<ns>-…`: the longest matching `<ns>` among all sites, so a
 * site whose name is a prefix of another (shop-com / shop-com-vn) never claims the other's containers.
 */
export function containerSiteDomain(containerName: string, nsByDomain: Record<string, string>): string | null {
  let best: { domain: string; len: number } | null = null
  for (const [domain, ns] of Object.entries(nsByDomain)) {
    const prefix = `dpsite-${ns}-`
    if (containerName.startsWith(prefix) && (!best || prefix.length > best.len)) {
      best = { domain, len: prefix.length }
    }
  }
  return best?.domain ?? null
}
