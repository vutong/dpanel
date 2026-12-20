import { readBody, setResponseStatus } from 'h3'
import { requireSitePerm } from '../../../utils/auth-guard'
import { assertSiteActive, getSite, normalizeSiteDomain } from '../../../utils/sites'
import { requestRollback } from '../../../utils/runtime/deploy'

/** Body { releaseId } — switch back to a kept release without rebuilding (deploy.md §3). */
export default defineEventHandler(async (event) => {
  requireSitePerm(event, 'deploy')
  const domain = normalizeSiteDomain(decodeURIComponent(getRouterParam(event, 'domain') || ''))
  const body = await readBody<{ releaseId?: string }>(event).catch(() => ({}))
  assertSiteActive(await getSite(domain))
  const result = await requestRollback(domain, String(body?.releaseId || ''), 'rollback')
  setResponseStatus(event, 202)
  return { ok: true, domain, ...result }
})
