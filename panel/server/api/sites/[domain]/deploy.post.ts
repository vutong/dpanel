import { readBody, setResponseStatus } from 'h3'
import { requireSiteApiCredentials } from '../../../utils/api-auth'
import { normalizeSiteDomain } from '../../../utils/sites'
import { requestDeploy } from '../../../utils/runtime/deploy'

/**
 * Deploy from CI (deploy.md §4–5). Headers x-dpanel-api-key / x-dpanel-api-secret of a key with
 * permission "deploy" bound to this site (403 otherwise). Body { tag?, ref? } → 202.
 */
export default defineEventHandler(async (event) => {
  const domain = normalizeSiteDomain(decodeURIComponent(getRouterParam(event, 'domain') || ''))
  await requireSiteApiCredentials(event, domain, 'deploy')
  const body = await readBody<{ tag?: string; ref?: string }>(event).catch(() => ({}))
  const result = await requestDeploy(domain, { ref: body?.ref ?? null, tag: body?.tag ?? null, source: 'api' })
  setResponseStatus(event, 202)
  return { ok: true, domain, ...result }
})
