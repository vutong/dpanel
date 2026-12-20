import { requireSitePerm } from '../../../../utils/auth-guard'
import { normalizeSiteDomain } from '../../../../utils/sites'
import { mkdirInSite } from '../../../../utils/site-files'

export default defineEventHandler(async (event) => {
  requireSitePerm(event, 'files')
  const domain = normalizeSiteDomain(decodeURIComponent(getRouterParam(event, 'domain') || ''))
  const body = await readBody<{ path?: string }>(event).catch(() => ({}))
  return mkdirInSite(domain, body?.path)
})
