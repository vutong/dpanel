import { getRequestIP, readBody } from 'h3'
import { requireAuth } from '../../../utils/auth-guard'
import { createApiKey, parsePermission } from '../../../utils/api-keys'
import { assertSiteActive, getSite, normalizeSiteDomain } from '../../../utils/sites'
import { appendSecurityEvent } from '../../../utils/security-events'

/**
 * "Create site key" (isolation.md §3): an API key bound to this site, plus the env lines to paste
 * into an env group. The secret is shown once.
 */
export default defineEventHandler(async (event) => {
  // API keys: owner / admin only.
  requireAuth(event)
  const domain = normalizeSiteDomain(decodeURIComponent(getRouterParam(event, 'domain') || ''))
  assertSiteActive(await getSite(domain))
  const body = await readBody<{ permission?: string; label?: string }>(event).catch(() => ({}))
  const permission = parsePermission(body?.permission || 'read_write')
  if (!permission) throw createError({ statusCode: 400, statusMessage: 'permission must be read, read_write or deploy' })
  const created = await createApiKey({
    label: body?.label || `${domain} (${permission})`,
    permission,
    siteDomain: domain
  })
  appendSecurityEvent({
    kind: 'secret_change',
    source: 'panel',
    domain,
    ip: getRequestIP(event, { xForwardedFor: true }) || null,
    action: 'site_key_created',
    detail: `${created.label} (${permission})`
  })
  const env =
    permission === 'deploy'
      ? null
      : [
          'DPANEL_API_BASE_URL=http://dpanel:3000',
          `DPANEL_API_KEY=${created.key}`,
          `DPANEL_API_SECRET=${created.secret}`
        ].join('\n')
  return { ...created, env }
})
