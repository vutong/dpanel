import { readBody } from 'h3'
import { requireAuth } from '../../../utils/auth-guard'
import { assertSiteActive, getSite, normalizeSiteDomain } from '../../../utils/sites'
import { readRuntimeSettings, writeRuntimeSettings } from '../../../utils/runtime/state'
import { runScript, scriptErrorMessage } from '../../../utils/stack'

/**
 * Admin toggles (isolation.md §2): { allowInternalApi?: boolean, databaseAccess?: boolean }.
 * Networks change right away (site-network-ensure.sh); no redeploy needed.
 */
export default defineEventHandler(async (event) => {
  requireAuth(event)
  const domain = normalizeSiteDomain(decodeURIComponent(getRouterParam(event, 'domain') || ''))
  assertSiteActive(await getSite(domain))
  const body = await readBody<{ allowInternalApi?: unknown; databaseAccess?: unknown }>(event).catch(() => ({}))
  const settings = await readRuntimeSettings(domain)
  if (typeof body?.allowInternalApi === 'boolean') settings.allowInternalApi = body.allowInternalApi
  if (typeof body?.databaseAccess === 'boolean') settings.databaseAccess = body.databaseAccess
  await writeRuntimeSettings(domain, settings)

  let networkError: string | null = null
  try {
    await runScript('site-network-ensure.sh', [domain], 60_000)
  } catch (e: unknown) {
    networkError = scriptErrorMessage(e)
  }
  return {
    ok: networkError === null,
    domain,
    allowInternalApi: settings.allowInternalApi,
    databaseAccess: settings.databaseAccess,
    networkError
  }
})
