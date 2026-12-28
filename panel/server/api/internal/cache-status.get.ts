import { requireAuth } from '../../utils/auth-guard'
import {
  isCollectorPaused,
  readCollectorState,
  reconcileOpRunning
} from '../../utils/cache-meta'
import { cacheFilePath } from '../../utils/cache-store'
import { latestStats, statsWatchers } from '../../utils/stats-sampler'
import { stat } from 'node:fs/promises'

export default defineEventHandler(async (event) => {
  requireAuth(event)

  const meta = await reconcileOpRunning()
  const collectorState = await readCollectorState()

  async function fileAgeSec(name: string): Promise<number | null> {
    try {
      const st = await stat(cacheFilePath(name))
      return Math.max(0, Math.floor((Date.now() - st.mtimeMs) / 1000))
    } catch {
      return null
    }
  }

  const stats = latestStats()

  return {
    ok: true,
    opRunning: meta.opRunning,
    opRunningSince: meta.opRunningSince,
    collectorPaused: isCollectorPaused(meta),
    diskTestActive: Boolean(meta.diskTestActive),
    pendingForce: meta.pendingForce,
    collectorLastRun: collectorState.collectorLastRun,
    statsAgeSec: stats ? Math.round((Date.now() - stats.at) / 1000) : null,
    statsWatchers: statsWatchers(),
    securityFileAgeSec: await fileAgeSec('security.json'),
    diskUsageFileAgeSec: await fileAgeSec('disk-usage.json')
  }
})
