import { requireSitePerm } from '../../../utils/auth-guard'
import {
  beginSiteOp,
  hasInProcessOp,
  isSiteOpKind,
  isSiteOpProcessAlive,
  runScriptDetached,
  siteOpStatusPath
} from '../../../utils/stack'
import { assertSiteActive, getSite, normalizeSiteDomain } from '../../../utils/sites'
import { readFile } from 'node:fs/promises'

/** PHP sites only — repair owner / mode of apps/<domain> after FTP or manual upload. */
export default defineEventHandler(async (event) => {
  requireSitePerm(event, 'deploy')
  const domain = normalizeSiteDomain(decodeURIComponent(getRouterParam(event, 'domain') || ''))

  const site = await getSite(domain)
  assertSiteActive(site)
  if (site.runtime !== 'php') {
    throw createError({ statusCode: 400, statusMessage: 'Fix permissions is only available for PHP sites' })
  }

  let busy = hasInProcessOp(domain)
  if (!busy) {
    try {
      const status = JSON.parse(await readFile(siteOpStatusPath(domain), 'utf8')) as { status?: string; op?: string }
      if (status.status === 'running') {
        busy = await isSiteOpProcessAlive(domain, isSiteOpKind(status.op) ? status.op : undefined)
      }
    } catch {
      /* no status file — ok */
    }
  }
  if (busy) {
    throw createError({ statusCode: 409, statusMessage: 'A site operation is already running — wait for it to finish' })
  }

  beginSiteOp(domain, 'fix-permissions', 'Fixing permissions…')
  runScriptDetached('site-fix-permissions.sh', [domain], {}, domain, 'fix-permissions')

  return { ok: true, accepted: true, background: true, domain, op: 'fix-permissions' }
})
