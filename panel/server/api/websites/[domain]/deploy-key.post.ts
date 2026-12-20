import { getRequestIP } from 'h3'
import { requireSitePerm } from '../../../utils/auth-guard'
import { assertSiteActive, getSite, normalizeSiteDomain } from '../../../utils/sites'
import { createDeployKey, deployKeyAddUrl, publicDeployKeyView } from '../../../utils/runtime/deploy-key'
import { appendSecurityEvent } from '../../../utils/security-events'

/**
 * Make a new read-only SSH deploy key for the site (deploy.md §1). Replaces the old key: add the new
 * public key on GitHub and remove the old one there. Only the public key is ever returned.
 */
export default defineEventHandler(async (event) => {
  requireSitePerm(event, 'config')
  const domain = normalizeSiteDomain(decodeURIComponent(getRouterParam(event, 'domain') || ''))
  const site = await getSite(domain)
  assertSiteActive(site)
  const record = await createDeployKey(domain)
  appendSecurityEvent({
    kind: 'secret_change',
    source: 'panel',
    domain,
    ip: getRequestIP(event, { xForwardedFor: true }) || null,
    action: 'deploy_key_generated',
    detail: record.fingerprint
  })
  return { ok: true, domain, deployKey: publicDeployKeyView(record), addUrl: deployKeyAddUrl(site.githubUrl) }
})
