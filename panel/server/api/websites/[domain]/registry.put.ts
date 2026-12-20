import { getRequestIP, readBody } from 'h3'
import { requireSitePerm } from '../../../utils/auth-guard'
import { assertSiteActive, getSite, normalizeSiteDomain } from '../../../utils/sites'
import { readRuntimeSettings, writeRuntimeSettings } from '../../../utils/runtime/state'
import { encryptString, secretsKeyFromEnv } from '../../../utils/runtime/secrets'
import { appendSecurityEvent } from '../../../utils/security-events'

const SERVER_RE = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?(:[0-9]{1,5})?$/
const USER_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/

/**
 * Private registry for the image runtime (deploy.md §5): { server, username, token }.
 * The token is stored encrypted and never returned. Login uses the site's own DOCKER_CONFIG.
 */
export default defineEventHandler(async (event) => {
  requireSitePerm(event, 'config')
  const domain = normalizeSiteDomain(decodeURIComponent(getRouterParam(event, 'domain') || ''))
  assertSiteActive(await getSite(domain))
  const body = await readBody<{ server?: string; username?: string; token?: string }>(event).catch(() => ({}))
  const server = String(body?.server || '').trim().toLowerCase()
  const username = String(body?.username || '').trim()
  const token = String(body?.token || '').trim()
  if (!SERVER_RE.test(server)) throw createError({ statusCode: 400, statusMessage: 'Registry must be a host name, e.g. ghcr.io' })
  if (!USER_RE.test(username)) throw createError({ statusCode: 400, statusMessage: 'Invalid user name' })
  if (!token || token.length > 4096 || /\s/.test(token)) throw createError({ statusCode: 400, statusMessage: 'Token is required' })

  const settings = await readRuntimeSettings(domain)
  settings.registry = { server, username, token: encryptString(token, secretsKeyFromEnv()) }
  await writeRuntimeSettings(domain, settings)
  appendSecurityEvent({
    kind: 'secret_change',
    source: 'panel',
    domain,
    ip: getRequestIP(event, { xForwardedFor: true }) || null,
    action: 'registry_token_saved',
    detail: `${server} (${username})`
  })
  return { ok: true, domain, registry: { server, username } }
})
