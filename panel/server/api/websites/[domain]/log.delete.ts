import { writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { requireSitePerm } from '../../../utils/auth-guard'
import { normalizeSiteDomain } from '../../../utils/sites'
import { clearSiteLog } from '../../../utils/site-log'
import { isSiteOpKind, siteCronLogPath, type SiteLogKind } from '../../../utils/stack'

export default defineEventHandler(async (event) => {
  requireSitePerm(event, 'deploy')
  const domain = normalizeSiteDomain(decodeURIComponent(getRouterParam(event, 'domain') || ''))

  const raw = String(getQuery(event).op || '').trim()
  if (raw === 'cron') {
    const path = siteCronLogPath(domain)
    if (existsSync(path)) await writeFile(path, '', 'utf8')
    return { ok: true as const, domain, op: raw }
  }
  if (raw !== 'container' && !isSiteOpKind(raw)) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Query op must be deploy, rollback, create, fix-permissions, cron, or container'
    })
  }
  const op: SiteLogKind = raw

  try {
    return await clearSiteLog(domain, op)
  } catch (e: unknown) {
    if (e && typeof e === 'object' && 'statusCode' in e) throw e
    const msg = e instanceof Error ? e.message : 'Could not clear log'
    throw createError({ statusCode: 500, statusMessage: msg })
  }
})
