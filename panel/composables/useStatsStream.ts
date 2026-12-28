export type LiveStats = {
  at: number
  host: {
    cpuPercent: number
    cpuCores: { index: number; percent: number }[]
    memUsedBytes: number
    memTotalBytes: number
    memInstalledBytes: number | null
    cpu: { model: string | null; cores: number | null; threads: number; sockets: number; virtual: boolean } | null
    diskUsedBytes: number
    diskTotalBytes: number
    diskKind: string
    disks: {
      name: string
      model: string | null
      kind: string
      sizeBytes: number
      unallocatedBytes: number | null
      system: boolean
    }[]
  }
  disk: {
    breakdown: { label: string; path: string; bytes: number | null }[]
    scannedAt: string | null
    scanning: boolean
    storage: {
      kind: string
      device: string
      readMbps: number | null
      writeMbps: number | null
      probedAt?: string
    } | null
  }
  containers: {
    /** Docker name. */
    name: string
    /** Name for people: site domain · service, or the stack service. */
    label: string
    cpuPercent: number | null
    memUsedBytes: number | null
    memLimitBytes: number | null
  }[]
}

export type StatsPoint = { t: number; cpu: number; mem: number }

/** Time shown by the chart — same as HISTORY_MS in server/utils/stats-sampler.ts. */
export const STATS_HISTORY_MS = 5 * 60_000

/** No event for this long: ask with a normal request (a proxy may be holding the stream back). */
const QUIET_MS = 5000
const LOST_MS = 12_000
const RECONNECT_MS = 10_000

/** Live dashboard stats: one stream while the tab is visible, nothing while it is hidden. */
export function useStatsStream() {
  const data = shallowRef<LiveStats | null>(null)
  const history = shallowRef<StatsPoint[]>([])
  const fetchError = ref('')
  const live = ref(true)

  let source: EventSource | null = null
  let openedAt = 0
  let lastDataAt = 0
  let watchdog: ReturnType<typeof setInterval> | null = null
  let asking = false

  function apply(payload: LiveStats & { history?: StatsPoint[] }) {
    lastDataAt = Date.now()
    live.value = true
    fetchError.value = ''
    const { history: full, ...stats } = payload
    // A slow fallback answer must not replace a newer live sample.
    if (!full && data.value && stats.at <= data.value.at) return
    data.value = stats
    if (full) {
      history.value = full
      return
    }
    const mem = stats.host.memTotalBytes ? (stats.host.memUsedBytes / stats.host.memTotalBytes) * 100 : 0
    history.value = [
      ...history.value.filter((p) => p.t > stats.at - STATS_HISTORY_MS),
      { t: stats.at, cpu: stats.host.cpuPercent, mem }
    ]
  }

  function onEvent(ev: MessageEvent<string>) {
    try {
      apply(JSON.parse(ev.data))
    } catch {
      /* ignore a broken frame */
    }
  }

  function connect() {
    source?.close()
    openedAt = Date.now()
    source = new EventSource('/api/docker/stats/stream')
    source.addEventListener('init', onEvent)
    source.addEventListener('stats', onEvent)
  }

  function disconnect() {
    source?.close()
    source = null
    if (watchdog) clearInterval(watchdog)
    watchdog = null
  }

  async function ask() {
    if (asking) return
    asking = true
    try {
      apply(await $fetch<LiveStats & { history: StatsPoint[] }>('/api/docker/stats', { timeout: 8000 }))
    } catch (e: unknown) {
      const err = e as { data?: { statusMessage?: string }; statusMessage?: string }
      if (!data.value) fetchError.value = err.data?.statusMessage || err.statusMessage || 'Could not load stats'
    } finally {
      asking = false
    }
  }

  function check() {
    const now = Date.now()
    // The browser retries dropped connections itself, but gives up (CLOSED) after an HTTP error.
    if (source?.readyState === EventSource.CLOSED && now - openedAt >= RECONNECT_MS) connect()
    const quiet = now - Math.max(lastDataAt, startedAt)
    if (quiet >= QUIET_MS) void ask()
    live.value = quiet < LOST_MS
  }

  let startedAt = 0
  function start() {
    if (document.hidden || watchdog) return
    startedAt = Date.now()
    connect()
    watchdog = setInterval(check, 2500)
  }

  function onVisibility() {
    if (document.hidden) disconnect()
    else start()
  }

  onMounted(() => {
    document.addEventListener('visibilitychange', onVisibility)
    start()
  })

  onUnmounted(() => {
    document.removeEventListener('visibilitychange', onVisibility)
    disconnect()
  })

  return { data, history, fetchError, live }
}
