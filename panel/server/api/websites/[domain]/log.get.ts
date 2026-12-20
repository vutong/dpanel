import { requireSitePerm } from '../../../utils/auth-guard'
import { normalizeSiteDomain } from '../../../utils/sites'
import { domainSlug, isSiteOpKind, runScript, siteCronLogPath, siteOpLogPath } from '../../../utils/stack'
import { readMicroCache, writeMicroCache } from '../../../utils/cache-store'
import { readFile, stat } from 'node:fs/promises'

const MAX_CHUNK = 96 * 1024
const MICRO_CACHE_MS = 2000

/** Query op = deploy (default) | rollback | create | fix-permissions | cron | container. */
export default defineEventHandler(async (event) => {
  requireSitePerm(event, 'view')
  const domain = normalizeSiteDomain(decodeURIComponent(getRouterParam(event, 'domain') || ''))

  const rawOp = String(getQuery(event).op || 'deploy').trim()
  if (rawOp === 'container') {
    let chunk = ''
    try {
      chunk = await runScript('site-app-logs.sh', [domain, '400'], 60_000)
    } catch (e: unknown) {
      chunk = e instanceof Error ? e.message : 'Could not read container logs'
    }
    return { domain, op: rawOp, offset: chunk.length, chunk, size: chunk.length, slug: domainSlug(domain), full: true }
  }
  if (rawOp !== 'cron' && !isSiteOpKind(rawOp)) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Query op must be deploy, rollback, create, fix-permissions, cron, or container'
    })
  }
  const op = rawOp

  const offset = Math.max(0, Number(getQuery(event).offset ?? 0) || 0)
  const cacheKey = `site-log:${domain}:${op}:${offset}`
  const cached = readMicroCache<Record<string, unknown>>(cacheKey, MICRO_CACHE_MS)
  if (cached) {
    return cached
  }

  const path = op === 'cron' ? siteCronLogPath(domain) : siteOpLogPath(domain, op)
  try {
    const size = (await stat(path)).size
    if (offset >= size) {
      // Do not cache tail-at-EOF — the log may still be growing.
      return { domain, op, offset: size, chunk: '', size, slug: domainSlug(domain), full: false }
    }
    const text = (await readFile(path)).toString('utf8')
    let chunk = text.slice(offset)
    let nextOffset = text.length
    if (chunk.length > MAX_CHUNK) {
      chunk = chunk.slice(0, MAX_CHUNK)
      nextOffset = offset + MAX_CHUNK
    }
    const result = { domain, op, offset: nextOffset, chunk, size, slug: domainSlug(domain), full: false }
    writeMicroCache(cacheKey, result)
    return result
  } catch {
    // Log file may not exist yet (job just started) — do not cache.
    return { domain, op, offset: 0, chunk: '', size: 0, slug: domainSlug(domain), full: false }
  }
})
