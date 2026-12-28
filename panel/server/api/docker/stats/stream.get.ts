import { getPrincipal, requireDashboard } from '../../../utils/auth-guard'
import { canDashboard, type Principal } from '../../../utils/permissions'
import { latestStats, statsHistory, subscribeStats, type DashboardStats } from '../../../utils/stats-sampler'
import { scopeStats } from '../../../utils/stats-scope'

/** The browser reconnects by itself. Also lets old nginx workers exit after a reload. */
const MAX_STREAM_MS = 10 * 60_000
/** Sign-out, disabled account and permission changes also end streams that are already open. */
const RECHECK_MS = 10_000

/**
 * Live dashboard stats (Server-Sent Events): `init` = sample + chart history, then `stats` per sample.
 * Only sends what the sampler already measured.
 */
export default defineEventHandler(async (event) => {
  let principal: Principal = requireDashboard(event)
  const { req, res } = event.node

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-store, no-transform',
    // nginx: pass each event on immediately.
    'X-Accel-Buffering': 'no'
  })
  res.write('retry: 1000\n\n')

  await new Promise<void>((resolve) => {
    let closed = false
    let sentInit = false
    let busy = false
    let checkedAt = Date.now()

    const close = () => {
      if (closed) return
      closed = true
      unsubscribe()
      clearTimeout(lifetime)
      res.end()
      resolve()
    }

    const send = async (stats: DashboardStats) => {
      // Slow client: skip samples instead of queueing them in memory.
      if (closed || busy || res.writableNeedDrain) return
      busy = true
      try {
        if (Date.now() - checkedAt >= RECHECK_MS) {
          checkedAt = Date.now()
          delete event.context.dpanelPrincipal
          const p = getPrincipal(event)
          if (!p || !canDashboard(p)) return close()
          principal = p
        }
        const scoped = await scopeStats(principal, stats)
        if (closed) return
        const payload = sentInit ? scoped : { ...scoped, history: statsHistory() }
        res.write(`event: ${sentInit ? 'stats' : 'init'}\ndata: ${JSON.stringify(payload)}\n\n`)
        sentInit = true
      } catch {
        close()
      } finally {
        busy = false
      }
    }

    const unsubscribe = subscribeStats((s) => void send(s))
    const lifetime = setTimeout(close, MAX_STREAM_MS)
    req.on('close', close)
    res.on('close', close)
    res.on('error', close)

    const now = latestStats()
    if (now) void send(now)
  })
})
