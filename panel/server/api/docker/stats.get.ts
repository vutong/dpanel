import { requireDashboard } from '../../utils/auth-guard'
import { latestStats, statsHistory } from '../../utils/stats-sampler'
import { scopeStats } from '../../utils/stats-scope'

/** Latest sample + chart history. Fallback for the live stream (stats/stream.get.ts). */
export default defineEventHandler(async (event) => {
  const p = requireDashboard(event)
  const stats = latestStats()
  if (!stats) throw createError({ statusCode: 503, statusMessage: 'Server stats are not available yet' })
  return { ...(await scopeStats(p, stats)), history: statsHistory() }
})
