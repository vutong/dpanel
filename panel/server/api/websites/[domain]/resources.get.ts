import { requireSitePerm } from '../../../utils/auth-guard'
import { assertSiteHasContainers, normalizeSiteDomain } from '../../../utils/sites'
import {
  getAppDirSizeBytes,
  readSiteResources
} from '../../../utils/site-resources'

/** Live site resources — no cache (business page). */
export default defineEventHandler(async (event) => {
  requireSitePerm(event, 'view')
  const domain = normalizeSiteDomain(decodeURIComponent(getRouterParam(event, 'domain') || ''))
  await assertSiteHasContainers(domain)

  const config = await readSiteResources(domain)
  const appDirBytes = await getAppDirSizeBytes(domain)
  return { domain, config, appDirBytes }
})
