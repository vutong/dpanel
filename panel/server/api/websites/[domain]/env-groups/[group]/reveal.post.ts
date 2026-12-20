import { getRequestIP, readBody } from 'h3'
import { requireSitePerm } from '../../../../../utils/auth-guard'
import { getSite, normalizeSiteDomain } from '../../../../../utils/sites'
import { assertGroupName, readGroupVars } from '../../../../../utils/runtime/env-groups'
import { ENV_NAME_RE } from '../../../../../utils/runtime/env-format'
import { appendSecurityEvent } from '../../../../../utils/security-events'

/** Body { name } → { value }. Every reveal is written to the security events (who, when, which). */
export default defineEventHandler(async (event) => {
  const email = requireSitePerm(event, 'config').email
  const domain = normalizeSiteDomain(decodeURIComponent(getRouterParam(event, 'domain') || ''))
  const group = String(getRouterParam(event, 'group') || '')
  assertGroupName(group)
  await getSite(domain)
  const body = await readBody<{ name?: string }>(event).catch(() => ({}))
  const name = String(body?.name || '')
  if (!ENV_NAME_RE.test(name)) throw createError({ statusCode: 400, statusMessage: 'Invalid variable name' })

  const vars = await readGroupVars(domain, group)
  if (!vars || !Object.prototype.hasOwnProperty.call(vars, name)) {
    throw createError({ statusCode: 404, statusMessage: 'Variable not found' })
  }
  appendSecurityEvent({
    kind: 'secret_reveal',
    source: 'panel',
    domain,
    ip: getRequestIP(event, { xForwardedFor: true }) || null,
    action: `${group}.${name}`,
    detail: `Shown to ${email}`
  })
  return { name, value: vars[name] }
})
