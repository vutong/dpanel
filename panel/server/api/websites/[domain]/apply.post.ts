import { setResponseStatus } from 'h3'
import { requireSitePerm } from '../../../utils/auth-guard'
import { assertSiteActive, getSite, normalizeSiteDomain } from '../../../utils/sites'
import { applyActiveRelease } from '../../../utils/runtime/deploy'

/** "Apply now": recreate the active release with the current env groups and limits (no rebuild). */
export default defineEventHandler(async (event) => {
  requireSitePerm(event, 'deploy')
  const domain = normalizeSiteDomain(decodeURIComponent(getRouterParam(event, 'domain') || ''))
  assertSiteActive(await getSite(domain))
  const result = await applyActiveRelease(domain)
  setResponseStatus(event, 202)
  return { ok: true, domain, ...result }
})
