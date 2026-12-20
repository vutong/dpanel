import { requireSitePerm } from '../../../utils/auth-guard'
import {
  isAnySiteOpProcessAlive,
  isSiteOpKind,
  isSiteOpProcessAlive,
  siteOpsLockPath,
  siteOpStatusPath,
  writeSiteOpStatus,
  type SiteOpKind
} from '../../../utils/stack'
import { readMicroCache, writeMicroCache } from '../../../utils/cache-store'
import { readFile } from 'node:fs/promises'
import { rmSync } from 'node:fs'

export type SiteOperationStatus = {
  domain?: string
  op?: string
  status: 'none' | 'running' | 'ok' | 'error'
  message?: string
  updatedAt?: string
}

/** Grace before treating a "running" site op with no visible process as stuck. */
const STUCK_GRACE_MS = 2 * 60_000
const MICRO_CACHE_MS = 2000

export default defineEventHandler(async (event) => {
  requireSitePerm(event, 'view')
  const domain = decodeURIComponent(getRouterParam(event, 'domain') || '').trim().toLowerCase()
  if (!domain) {
    throw createError({ statusCode: 400, statusMessage: 'Domain is required' })
  }

  const cacheKey = `site-op:${domain}`
  const cached = readMicroCache<SiteOperationStatus>(cacheKey, MICRO_CACHE_MS)
  if (cached) {
    return cached
  }

  let status: SiteOperationStatus
  try {
    status = JSON.parse(await readFile(siteOpStatusPath(domain), 'utf8')) as SiteOperationStatus
  } catch {
    const none = { domain, status: 'none' as const }
    writeMicroCache(cacheKey, none)
    return none
  }

  if (status.status !== 'running') {
    writeMicroCache(cacheKey, status)
    return status
  }

  const op: SiteOpKind | undefined = isSiteOpKind(status.op) ? status.op : undefined

  // This domain's deploy / rollback / create process (or in-panel deploy step) is alive ⇒ still working.
  if (await isSiteOpProcessAlive(domain, op)) {
    writeMicroCache(cacheKey, status)
    return status
  }

  const updatedAtMs = status.updatedAt ? Date.parse(status.updatedAt) : 0
  const ageMs = Date.now() - (Number.isNaN(updatedAtMs) ? 0 : updatedAtMs)

  // Fresh start / brief pgrep gap — wait. Do NOT treat the global .site-ops.lock as liveness.
  if (ageMs < STUCK_GRACE_MS) {
    writeMicroCache(cacheKey, status)
    return status
  }

  if (!(await isAnySiteOpProcessAlive())) {
    try {
      rmSync(siteOpsLockPath(), { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }

  const stuckOp: SiteOpKind = op || 'deploy'
  const message =
    stuckOp === 'fix-permissions'
      ? 'Operation was interrupted (no process running). Retry Fix permissions.'
      : 'Operation was interrupted (no process running). Retry Deploy.'
  writeSiteOpStatus(domain, stuckOp, 'error', message)
  const result = {
    domain,
    op: stuckOp,
    status: 'error' as const,
    message,
    updatedAt: new Date().toISOString()
  }
  writeMicroCache(cacheKey, result)
  return result
})
