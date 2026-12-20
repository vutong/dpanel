import { requireSitePerm } from '../../../utils/auth-guard'
import { getSite, normalizeSiteDomain } from '../../../utils/sites'
import { readRuntimeView } from '../../../utils/runtime/info'

/** Runtime of a site: services, active release, previous releases, last errors (deploy.md §6). No secrets. */
export default defineEventHandler(async (event) => {
  requireSitePerm(event, 'view')
  const domain = normalizeSiteDomain(decodeURIComponent(getRouterParam(event, 'domain') || ''))
  await getSite(domain)
  return readRuntimeView(domain)
})
