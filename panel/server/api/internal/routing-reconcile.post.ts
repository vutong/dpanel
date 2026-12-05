import { readBody } from 'h3'
import { assertKeyForSite, requireApiCredentials } from '../../utils/api-auth'
import { applySiteRoutingNow } from '../../utils/apply-site-routing'
import { normalizeHostname, readSiteRouting, writeSiteRouting } from '../../utils/site-routing'
import { assertSiteActive, assertSiteHasHttpService, getSite } from '../../utils/sites'

/**
 * Replace extraDomains for a Node site with the exact hostname list from the app (MongoDB).
 * Removes nginx hostnames that are no longer in the database.
 */
export default defineEventHandler(async (event) => {
  const apiKey = await requireApiCredentials(event, 'read_write')

  const body = await readBody<{
    siteDomain?: string
    hostnames?: string[]
  }>(event).catch(() => ({}))

  const siteDomain = normalizeHostname(String(body?.siteDomain || ''))
  if (!siteDomain) {
    throw createError({ statusCode: 400, statusMessage: 'Missing siteDomain' })
  }
  assertKeyForSite(apiKey, siteDomain)
  await assertSiteHasHttpService(siteDomain)
  assertSiteActive(await getSite(siteDomain))

  const primary = siteDomain
  const incoming = Array.isArray(body?.hostnames) ? body.hostnames : []
  const nextSet = new Set<string>()
  for (const raw of incoming) {
    const host = normalizeHostname(String(raw))
    if (!host || host === primary) continue
    nextSet.add(host)
  }

  const current = await readSiteRouting(siteDomain)
  const prevSet = new Set(current.extraDomains)

  const added = [...nextSet].filter((h) => !prevSet.has(h))
  const removed = [...prevSet].filter((h) => !nextSet.has(h))

  await writeSiteRouting(siteDomain, {
    wildcardBase: current.wildcardBase,
    extraDomains: [...nextSet]
  })

  const applied = await applySiteRoutingNow(siteDomain)

  return {
    ok: true,
    siteDomain,
    total: nextSet.size,
    added,
    removed,
    ...applied
  }
})
