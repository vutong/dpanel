import { requireSitePerm } from '../../../utils/auth-guard'
import { getSite, normalizeSiteDomain } from '../../../utils/sites'
import { readRuntimeSettings, writeRuntimeSettings } from '../../../utils/runtime/state'

/** Forget the registry login (public images only from now on). */
export default defineEventHandler(async (event) => {
  requireSitePerm(event, 'config')
  const domain = normalizeSiteDomain(decodeURIComponent(getRouterParam(event, 'domain') || ''))
  await getSite(domain)
  const settings = await readRuntimeSettings(domain)
  settings.registry = null
  await writeRuntimeSettings(domain, settings)
  return { ok: true, domain }
})
