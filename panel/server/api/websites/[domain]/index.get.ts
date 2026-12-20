import { requireSitePerm } from '../../../utils/auth-guard'
import { getSite, normalizeSiteDomain, siteRuntimeProblem, withPendingMeta } from '../../../utils/sites'
import { getAppDirSizeBytes, readSiteResources } from '../../../utils/site-resources'
import { getRuntimeInfo } from '../../../../utils/runtimes'

/** Live site detail — no cache (business page). Runtime details: GET …/runtime. */
export default defineEventHandler(async (event) => {
  requireSitePerm(event, 'view')
  const domain = normalizeSiteDomain(decodeURIComponent(getRouterParam(event, 'domain') || ''))
  const site = withPendingMeta(await getSite(domain))

  let resources = null
  if (getRuntimeInfo(site.runtime)?.hasContainers) {
    const cfg = await readSiteResources(domain)
    const appDirBytes = await getAppDirSizeBytes(domain)
    resources = { ...cfg, appDirBytes }
  }

  return { site: { ...site, runtimeProblem: siteRuntimeProblem(site) }, resources }
})
