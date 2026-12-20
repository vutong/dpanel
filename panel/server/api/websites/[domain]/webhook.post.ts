import { getRequestIP } from 'h3'
import { requireSitePerm } from '../../../utils/auth-guard'
import { assertSiteActive, getSite, normalizeSiteDomain } from '../../../utils/sites'
import { readRuntimeSettings, writeRuntimeSettings } from '../../../utils/runtime/state'
import { encryptString, secretsKeyFromEnv } from '../../../utils/runtime/secrets'
import { generateHookId, generateWebhookSecret } from '../../../utils/runtime/webhook'
import { appendSecurityEvent } from '../../../utils/security-events'

/**
 * Create or replace the GitHub webhook of a site (deploy.md §4). The secret is returned ONCE;
 * only its encrypted form is stored. The old hookId stops working immediately.
 */
export default defineEventHandler(async (event) => {
  requireSitePerm(event, 'config')
  const domain = normalizeSiteDomain(decodeURIComponent(getRouterParam(event, 'domain') || ''))
  const site = await getSite(domain)
  assertSiteActive(site)
  if (!site.githubUrl) {
    throw createError({ statusCode: 400, statusMessage: 'Set a GitHub repository for this site first' })
  }
  const hookId = generateHookId()
  const secret = generateWebhookSecret()
  const settings = await readRuntimeSettings(domain)
  settings.webhook = { hookId, secret: encryptString(secret, secretsKeyFromEnv()) }
  await writeRuntimeSettings(domain, settings)
  appendSecurityEvent({
    kind: 'secret_change',
    source: 'panel',
    domain,
    ip: getRequestIP(event, { xForwardedFor: true }) || null,
    action: 'webhook_generated',
    detail: null
  })
  return { ok: true, domain, hookId, path: `/api/hooks/github/${hookId}`, secret }
})
