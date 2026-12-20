import { readBody, setResponseStatus } from 'h3'
import { requireAuth } from '../../../utils/auth-guard'
import { assertSiteActive, getSite, normalizeSiteDomain } from '../../../utils/sites'
import { requestRuntimeSwitch } from '../../../utils/runtime/deploy'

/**
 * Change the runtime of a site (site page → Deploy → Change runtime). Body { runtime, tag?, confirm }.
 * `confirm` must be the domain: the old runtime, its releases and the code in apps/<domain>/ are
 * removed, the code is downloaded again from GitHub. Returns 202; progress via /operation and
 * /log?op=deploy (same console as Deploy).
 */
export default defineEventHandler(async (event) => {
  requireAuth(event) // changing the runtime: owner / admin only
  const domain = normalizeSiteDomain(decodeURIComponent(getRouterParam(event, 'domain') || ''))
  const body = await readBody<{ runtime?: string; tag?: string; confirm?: string }>(event).catch(() => ({}))

  const site = await getSite(domain)
  assertSiteActive(site)
  if (String(body?.confirm || '').trim().toLowerCase() !== site.domain.toLowerCase()) {
    throw createError({ statusCode: 400, statusMessage: 'Type the domain to confirm' })
  }

  const result = await requestRuntimeSwitch(domain, { runtime: body?.runtime, tag: body?.tag })
  setResponseStatus(event, 202)
  return { ok: true, domain, ...result }
})
