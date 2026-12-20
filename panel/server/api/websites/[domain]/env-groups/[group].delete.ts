import { requireSitePerm } from '../../../../utils/auth-guard'
import { assertSiteActive, getSite, normalizeSiteDomain } from '../../../../utils/sites'
import { assertGroupName, deleteGroup } from '../../../../utils/runtime/env-groups'

/** Delete a whole env group (a group still used by dpanel.yml is created again, empty, at the next deploy). */
export default defineEventHandler(async (event) => {
  requireSitePerm(event, 'config')
  const domain = normalizeSiteDomain(decodeURIComponent(getRouterParam(event, 'domain') || ''))
  const group = String(getRouterParam(event, 'group') || '')
  assertGroupName(group)
  assertSiteActive(await getSite(domain))
  await deleteGroup(domain, group)
  return { ok: true, domain, group }
})
