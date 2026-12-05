import { requireAuth } from '../../../utils/auth-guard'
import { requestForceRefresh } from '../../../utils/cache-meta'
import { assertSiteHasContainers, assertSiteActive, normalizeSiteDomain } from '../../../utils/sites'
import { readSiteResources, writeSiteResources } from '../../../utils/site-resources'
import { runScript, scriptErrorMessage } from '../../../utils/stack'
import { refreshPlanLimits } from '../../../utils/runtime/deploy'
import { readRuntimeState } from '../../../utils/runtime/state'
import { isRuntimeId } from '../../../../utils/runtimes'

/**
 * Site ceiling (resources.md). Body { cpuLimit, memoryMb, diskGb } — 0 = no limit.
 * The new ceiling is split again between the services of the active release; values declared in
 * dpanel.yml that no longer fit are rejected (400) before anything is saved.
 */
export default defineEventHandler(async (event) => {
  requireAuth(event)
  const domain = normalizeSiteDomain(decodeURIComponent(getRouterParam(event, 'domain') || ''))
  const site = await assertSiteHasContainers(domain)
  assertSiteActive(site)

  const body = await readBody<{ cpuLimit?: number; memoryMb?: number; diskGb?: number }>(event).catch(() => ({}))
  const previous = await readSiteResources(domain)
  const next = {
    cpuLimit: body?.cpuLimit ?? previous.cpuLimit,
    memoryMb: body?.memoryMb ?? previous.memoryMb,
    diskGb: body?.diskGb ?? previous.diskGb
  }

  const state = isRuntimeId(site.runtime) ? await readRuntimeState(domain, site.runtime) : null
  const active = state?.activeRelease ?? null

  if (active) {
    // Normalise exactly like writeSiteResources would, without writing yet.
    const errors = await refreshPlanLimits(domain, active, {
      ceiling: {
        memoryMb: Math.max(0, Math.floor(Number(next.memoryMb) || 0)),
        cpuLimit: Math.max(0, Number(next.cpuLimit) || 0)
      },
      dryRun: true
    })
    if (errors.length) {
      throw createError({
        statusCode: 400,
        statusMessage: `This limit is too small for dpanel.yml: ${errors.map((e) => e.message).join('; ')}`,
        data: { errors }
      })
    }
  }

  const saved = await writeSiteResources(domain, next)
  if (active) {
    await refreshPlanLimits(domain, active)
    try {
      await runScript('site-resources-apply.sh', [domain], 120_000)
    } catch (e: unknown) {
      throw createError({
        statusCode: 500,
        statusMessage: `Limits saved but container update failed: ${scriptErrorMessage(e)}`
      })
    }
  }

  await requestForceRefresh('site-resources')
  return { domain, config: saved, appDirBytes: null, applied: active !== null }
})
