import { requireSession } from '../../utils/auth-guard'
import { filterBySite } from '../../utils/permissions'
import { readSitesJson } from '../../utils/cache-store'
import { siteRuntimeProblem, withPendingMeta, type SiteRecord } from '../../utils/sites'
import { stateExists } from '../../utils/runtime/state'

/** Live sites registry — no cache (business page). */
export default defineEventHandler(async (event) => {
  const principal = requireSession(event)

  const raw = await readSitesJson<SiteRecord[]>()
  if (raw === null) {
    throw createError({ statusCode: 500, statusMessage: 'sites.json not found or invalid' })
  }

  const sites = filterBySite(principal, Array.isArray(raw) ? raw : [], (s) => s.domain).map((s) => {
    const problem =
      siteRuntimeProblem(s) ??
      (s.domain && !stateExists(s.domain)
        ? 'Created by an older dpanel version — delete this site and create it again'
        : null)
    return { ...withPendingMeta(s), runtimeProblem: problem }
  })
  return { sites }
})
