import { requireSitePerm } from '../../../utils/auth-guard'
import { getSite, normalizeSiteDomain } from '../../../utils/sites'
import { readRuntimeSettings, writeRuntimeSettings } from '../../../utils/runtime/state'

/** Turn the GitHub webhook off (the hookId returns 401 from now on). */
export default defineEventHandler(async (event) => {
  requireSitePerm(event, 'config')
  const domain = normalizeSiteDomain(decodeURIComponent(getRouterParam(event, 'domain') || ''))
  await getSite(domain)
  const settings = await readRuntimeSettings(domain)
  settings.webhook = null
  await writeRuntimeSettings(domain, settings)
  return { ok: true, domain }
})
