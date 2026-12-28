<template>
  <section class="card docker-stats" :aria-busy="statsLoading">
    <p v-if="data && !live" class="cache-hint pill pill-warn">
      Connection lost — showing the last values. Retrying…
    </p>
    <p v-if="fetchError && !data" class="alert alert-error">{{ fetchError }}</p>

    <div v-else class="stats-layout">
      <div class="stats-main">
        <!-- Chart -->
        <div class="chart-wrap">
          <div v-if="!chartReady" class="chart-skeleton" aria-hidden="true">
            <span class="skeleton skeleton-block chart-skeleton-block" />
            <div class="chart-axis chart-axis-skel">
              <span class="skeleton skeleton-text" style="width: 1.5rem" />
              <span class="skeleton skeleton-text" style="width: 1.5rem" />
              <span class="skeleton skeleton-text" style="width: 2rem" />
            </div>
          </div>
          <template v-else>
            <svg
              class="chart-svg"
              viewBox="0 0 400 120"
              preserveAspectRatio="none"
              aria-label="CPU and RAM usage over time"
            >
              <line
                v-for="y in gridYs"
                :key="y"
                x1="0"
                :y1="y"
                x2="400"
                :y2="y"
                class="grid-line"
              />
              <polyline v-if="cpuPoints" :points="cpuPoints" class="line cpu" fill="none" />
              <polyline v-if="memPoints" :points="memPoints" class="line mem" fill="none" />
            </svg>
            <div class="chart-axis">
              <span>0%</span>
              <span>50%</span>
              <span>100%</span>
            </div>
          </template>
        </div>

        <!-- Containers -->
        <div class="containers-head">
          <h3 class="sub-title">
            Containers
            <span v-if="containers.length" class="sub-note">{{ containersExpanded ? `${visibleContainers.length} of ${containers.length}` : containers.length }}</span>
          </h3>
          <div v-if="!statsLoading && containers.length" class="containers-head-actions">
            <label v-if="containersExpanded" class="limit-select-wrap">
              <span class="muted">Show</span>
              <select v-model.number="containerLimit" class="limit-select">
                <option v-for="n in containerLimitOptions" :key="n" :value="n">{{ n }}</option>
              </select>
            </label>
            <button
              type="button"
              class="toggle-btn"
              @click="containersExpanded = !containersExpanded"
            >
              {{ containersExpanded ? 'Hide list' : 'Show list' }}
            </button>
          </div>
          <span
            v-else-if="statsLoading"
            class="skeleton skeleton-text"
            style="width: 5.5rem"
            aria-hidden="true"
          />
        </div>
        <div v-if="statsLoading" class="skel-table" aria-hidden="true">
          <div v-for="n in 7" :key="n" class="skeleton-row skel-table-row">
            <span class="skeleton skeleton-line" style="width: 48%" />
            <span class="skeleton skeleton-line" style="width: 16%" />
            <span class="skeleton skeleton-line" style="width: 22%" />
          </div>
        </div>
        <p v-else-if="!containers.length" class="muted empty">No running containers.</p>
        <div v-else-if="containersExpanded" class="table-wrap containers-table-wrap">
          <table class="table stats-table compact">
            <thead>
              <tr>
                <th>
                  <button
                    type="button"
                    class="th-sort"
                    :class="{ active: containerSort === 'name' }"
                    @click="containerSort = 'name'"
                  >
                    Container
                    <span class="sort-icons" aria-hidden="true">
                      <i class="sort-up" />
                      <i class="sort-down" />
                    </span>
                  </button>
                </th>
                <th class="num">
                  <button
                    type="button"
                    class="th-sort th-sort-num"
                    :class="{ active: containerSort === 'cpu' }"
                    @click="containerSort = 'cpu'"
                  >
                    CPU %
                    <span class="sort-icons" aria-hidden="true">
                      <i class="sort-up" />
                      <i class="sort-down" />
                    </span>
                  </button>
                </th>
                <th class="num">
                  <button
                    type="button"
                    class="th-sort th-sort-num"
                    :class="{ active: containerSort === 'mem' }"
                    @click="containerSort = 'mem'"
                  >
                    RAM
                    <span class="sort-icons" aria-hidden="true">
                      <i class="sort-up" />
                      <i class="sort-down" />
                    </span>
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="c in visibleContainers" :key="c.name">
                <td>
                  {{ c.label }}
                  <code v-if="c.label !== c.name" class="row-label cname">{{ c.name }}</code>
                </td>
                <td class="num">{{ c.cpuPercent === null ? '—' : `${c.cpuPercent.toFixed(2)}%` }}</td>
                <td class="num">
                  {{ c.memUsedBytes === null ? '—' : formatBinaryBytes(c.memUsedBytes) }}
                  <span v-if="c.memLimitBytes" class="limit-of"
                    >/ {{ formatBinaryBytes(c.memLimitBytes) }}</span
                  >
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Stack folders: closed by default, measuring them takes a while -->
        <div v-if="isAdmin" class="containers-head folders-head">
          <h3 class="sub-title">
            Stack folders
            <span v-if="scannedLabel" class="sub-note">{{ scannedLabel }}</span>
          </h3>
          <button
            type="button"
            class="toggle-btn"
            :aria-expanded="foldersExpanded"
            @click="foldersExpanded = !foldersExpanded"
          >
            {{ foldersExpanded ? 'Hide list' : 'Show list' }}
          </button>
        </div>
        <template v-if="isAdmin && foldersExpanded">
          <div v-if="statsLoading" class="skel-table" aria-hidden="true">
            <div v-for="n in 5" :key="n" class="skeleton-row skel-table-row">
              <span class="skeleton skeleton-line" style="width: 42%" />
              <span class="skeleton skeleton-line" style="width: 18%" />
              <span class="skeleton skeleton-line" style="width: 14%" />
            </div>
          </div>
          <p v-else-if="!diskBreakdownRows.length" class="muted empty">Folder sizes will be measured shortly.</p>
          <div v-else class="table-wrap disk-table-wrap">
            <table class="table stats-table compact">
              <thead>
                <tr>
                  <th>Path</th>
                  <th class="num">Size</th>
                  <th class="num">Share</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in diskBreakdownRows" :key="row.path">
                  <td>
                    <code>{{ row.path }}/</code>
                    <span class="row-label">{{ row.label }}</span>
                  </td>
                  <td class="num">
                    <span
                      v-if="row.bytes === null && disk?.scanning"
                      class="skeleton skeleton-text"
                      style="width: 4rem"
                      title="Measuring…"
                    />
                    <template v-else>{{ row.bytes === null ? '—' : formatBinaryBytes(row.bytes) }}</template>
                  </td>
                  <td class="num">{{ breakdownShare(row.bytes) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </div>

      <div class="stats-side">
        <aside class="host-metrics" aria-label="Server metrics">
          <h3 class="metrics-title">Server</h3>

          <template v-if="statsLoading">
            <div v-for="n in 3" :key="n" class="metric-row" aria-hidden="true">
              <span class="skeleton" style="width: 1.25rem; height: 1.25rem; border-radius: 4px" />
              <div class="metric-body">
                <span class="skeleton skeleton-text" style="width: 2.5rem; margin-bottom: 0.35rem" />
                <span class="skeleton skeleton-line" style="width: 70%; margin-bottom: 0.4rem" />
                <span class="skeleton skeleton-bar" />
              </div>
            </div>
          </template>
          <template v-else>
            <div class="metric-row">
              <span class="metric-icon" aria-hidden="true">🧠</span>
              <div class="metric-body">
                <span class="metric-name">RAM</span>
                <span class="metric-detail">
                  {{ formatBinaryBytes(host?.memUsedBytes) }}
                  <span class="metric-pct">({{ memPct.toFixed(0) }}%)</span>
                  <span class="metric-of">/ {{ formatBinaryBytes(host?.memTotalBytes) }}</span>
                </span>
                <div class="bar metric-bar">
                  <div class="bar-fill mem" :style="{ width: `${memPct}%` }" />
                </div>
                <p v-if="installedRam" class="metric-note">{{ installedRam }}</p>
              </div>
            </div>

            <div class="metric-row">
              <span class="metric-icon" aria-hidden="true">💾</span>
              <div class="metric-body">
                <span class="metric-name">Disk · system volume</span>
                <div class="metric-detail-row">
                  <span class="metric-detail">
                    {{ formatBinaryBytes(host?.diskUsedBytes) }}
                    <span v-if="host?.diskKind" class="disk-kind">{{ host.diskKind }}</span>
                    <span class="metric-pct">({{ systemDiskPct.toFixed(0) }}%)</span>
                    <span class="metric-of">/ {{ formatBinaryBytes(host?.diskTotalBytes) }}</span>
                  </span>
                  <button
                    v-if="isAdmin"
                    type="button"
                    class="disk-check-btn"
                    :disabled="diskTesting"
                    @click="runDiskTest"
                  >
                    {{ diskTesting ? 'Checking…' : 'Check' }}
                  </button>
                </div>
                <div class="bar metric-bar">
                  <div class="bar-fill disk-sys" :style="{ width: `${systemDiskPct}%` }" />
                </div>
                <p v-if="diskSpeed" class="metric-note">{{ diskSpeed }}</p>
                <ul v-if="host?.disks.length" class="disk-list">
                  <li v-for="d in host.disks" :key="d.name">
                    <span>
                      <code>{{ d.name }}</code>
                      <span class="disk-kind">{{ d.kind }}</span>
                      {{ formatDecimalBytes(d.sizeBytes) }}
                      <span class="metric-of">({{ formatBinaryBytes(d.sizeBytes) }})</span>
                    </span>
                    <span v-if="d.model" class="metric-note">{{ d.model }}</span>
                    <span v-if="hasUnallocated(d)" class="metric-note disk-unallocated">
                      {{ formatBinaryBytes(d.unallocatedBytes) }} not allocated to any volume
                    </span>
                  </li>
                </ul>
                <p v-if="diskTestError" class="disk-test-error">{{ diskTestError }}</p>
              </div>
            </div>

            <div class="metric-row metric-row-cpu">
              <span class="metric-icon" aria-hidden="true">⚡</span>
              <div class="metric-body">
                <span class="metric-name">CPU · avg {{ currentCpu.toFixed(1) }}%</span>
                <p v-if="cpuSummary" class="metric-note">{{ cpuSummary }}</p>
                <ul v-if="cpuCores.length" class="cpu-list">
                  <li v-for="core in cpuCores" :key="core.index">
                    <span class="cpu-label">CPU {{ core.index + 1 }}</span>
                    <div class="cpu-track">
                      <div class="cpu-fill" :style="{ width: `${core.percent}%` }" />
                    </div>
                    <span class="cpu-pct">{{ core.percent.toFixed(0) }}%</span>
                  </li>
                </ul>
                <div v-else class="cpu-skel" aria-hidden="true">
                  <div v-for="n in 4" :key="n" class="skeleton-row" style="margin-bottom: 0.4rem">
                    <span class="skeleton skeleton-line-sm" style="width: 3rem" />
                    <span class="skeleton skeleton-bar" style="flex: 1" />
                    <span class="skeleton skeleton-line-sm" style="width: 2rem" />
                  </div>
                </div>
              </div>
            </div>
          </template>
        </aside>

        <SecurityDashboardPanel />
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { formatBinaryBytes, formatDecimalBytes } from '~/composables/useFormatBytes'
import { STATS_HISTORY_MS, useStatsStream, type LiveStats } from '~/composables/useStatsStream'

const { isAdmin } = useAuthMe()
const { data, history, fetchError, live } = useStatsStream()
const containersExpanded = ref(true)
const foldersExpanded = ref(false)
const diskTesting = ref(false)
const diskTestError = ref('')
const containerLimitOptions = [7, 25, 50, 100, 200, 350] as const
const containerLimit = ref<(typeof containerLimitOptions)[number]>(7)
const containerSort = ref<'name' | 'cpu' | 'mem'>('mem')

/** First payload not yet loaded — show per-section skeletons. */
const statsLoading = computed(() => !data.value && !fetchError.value)
/** Chart needs ≥2 samples before drawing. */
const chartReady = computed(() => history.value.length >= 2)

const gridYs = [0, 30, 60, 90, 120]

const host = computed(() => data.value?.host)
const currentCpu = computed(() => data.value?.host.cpuPercent ?? 0)

const disk = computed(() => data.value?.disk)
const containers = computed(() => data.value?.containers ?? [])
const cpuCores = computed(() => host.value?.cpuCores ?? [])

const diskBreakdownRows = computed(() => {
  const rows = [...(disk.value?.breakdown ?? [])]
  if (!rows.length) return []
  return rows.sort((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0))
})

const visibleContainers = computed(() => {
  const key = containerSort.value
  const sorted = [...containers.value].sort((a, b) => {
    if (key === 'cpu') return (b.cpuPercent ?? 0) - (a.cpuPercent ?? 0)
    if (key === 'name') return a.label.localeCompare(b.label)
    return (b.memUsedBytes ?? 0) - (a.memUsedBytes ?? 0)
  })
  return sorted.slice(0, containerLimit.value)
})

const memPct = computed(() => memPctFromHost(host.value))

const stackBytes = computed(() =>
  (disk.value?.breakdown ?? []).reduce((sum, row) => sum + (row.bytes ?? 0), 0)
)

const scannedLabel = computed(() => {
  if (disk.value?.scanning) return 'measuring…'
  const at = Date.parse(disk.value?.scannedAt || '')
  if (!at || !data.value) return ''
  const min = Math.max(0, Math.round((data.value.at - at) / 60_000))
  const age = min < 1 ? 'just now' : min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`
  return `${formatBinaryBytes(stackBytes.value)} in total · measured ${age}`
})

const diskSpeed = computed(() => {
  const s = disk.value?.storage
  if (!s) return ''
  const parts = [
    s.readMbps !== null ? `Read ${s.readMbps} MB/s` : '',
    s.writeMbps !== null ? `Write ${s.writeMbps} MB/s` : ''
  ]
  return parts.filter(Boolean).join(' · ')
})

const systemDiskPct = computed(() => {
  const h = host.value
  if (!h?.diskTotalBytes) return 0
  return Math.min(100, ((h.diskUsedBytes || 0) / h.diskTotalBytes) * 100)
})

const cpuSummary = computed(() => {
  const c = host.value?.cpu
  if (!c) return ''
  const n = (count: number, unit: string) => `${count} ${unit}${count === 1 ? '' : 's'}`
  // On a VM the host decides what a "core" is: only the number of vCPUs is certain.
  const count = c.virtual
    ? `${c.threads} vCPU`
    : [c.cores !== null ? n(c.cores, 'core') : '', n(c.threads, 'thread')].filter(Boolean).join(' / ')
  return [c.model, c.sockets > 1 && !c.virtual ? `${c.sockets} CPUs` : '', count].filter(Boolean).join(' · ')
})

const installedRam = computed(() => {
  const h = host.value
  // Below the usable amount the figure cannot be right (memory blocks not all exposed).
  if (!h?.memInstalledBytes || h.memInstalledBytes < h.memTotalBytes) return ''
  return `${formatBinaryBytes(h.memInstalledBytes)} installed`
})

/** Alignment gaps and boot areas are normal; LVM space left out by the Ubuntu installer is not. */
function hasUnallocated(d: LiveStats['host']['disks'][number]): boolean {
  return d.unallocatedBytes !== null && d.unallocatedBytes >= 1024 ** 3
}

async function runDiskTest() {
  diskTestError.value = ''
  diskTesting.value = true
  try {
    const result = await $fetch<{ ok: boolean; error?: string }>('/api/docker/disk/test', { method: 'POST' })
    if (!result.ok) {
      diskTestError.value = result.error || 'Disk test failed'
    }
    // The result arrives with the next live sample.
  } catch (e: unknown) {
    const err = e as { data?: { statusMessage?: string }; statusMessage?: string }
    diskTestError.value = err.data?.statusMessage || err.statusMessage || 'Disk test failed'
  } finally {
    diskTesting.value = false
  }
}

function memPctFromHost(h?: LiveStats['host']) {
  if (!h?.memTotalBytes) return 0
  return Math.min(100, (h.memUsedBytes / h.memTotalBytes) * 100)
}

function breakdownShare(bytes: number | null) {
  const total = stackBytes.value
  if (!total || bytes === null) return '—'
  return `${((bytes / total) * 100).toFixed(1)}%`
}

/** X is time, not sample number: samples are 5 s apart while nobody watches, 1 s otherwise. */
function chartPoints(key: 'cpu' | 'mem'): string {
  const pts = history.value
  if (pts.length < 2) return ''
  const w = 400
  const h = 120
  const end = pts.at(-1)!.t
  return pts
    .map((p) => {
      const x = Math.max(0, (1 - (end - p.t) / STATS_HISTORY_MS) * w)
      const y = h - (Math.min(100, Math.max(0, p[key])) / 100) * h
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
}

const cpuPoints = computed(() => chartPoints('cpu'))
const memPoints = computed(() => chartPoints('mem'))
</script>

<style scoped>
.docker-stats {
  margin-top: 0;
}

.cache-hint {
  font-size: var(--text-xs);
  margin: 0 0 0.65rem;
}

.stats-layout {
  display: grid;
  grid-template-columns: 1fr;
  gap: 1.25rem;
}

@media (min-width: 960px) {
  .stats-layout {
    grid-template-columns: minmax(0, 2fr) minmax(240px, 1fr);
    align-items: start;
  }
}

.stats-main {
  min-width: 0;
}

.stats-side {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  min-width: 0;
}

.host-metrics {
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 1rem 1rem 0.85rem;
}

.metrics-title {
  font-size: 0.72rem;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--muted);
  margin: 0 0 0.85rem;
  font-weight: 600;
}

.metric-row {
  display: flex;
  gap: 0.65rem;
  margin-bottom: 1rem;
}

.metric-row-cpu {
  margin-bottom: 0.5rem;
}

.metric-icon {
  font-size: 1.1rem;
  line-height: 1;
  flex-shrink: 0;
  width: 1.35rem;
  text-align: center;
  margin-top: 0.1rem;
}

.metric-body {
  flex: 1;
  min-width: 0;
}

.metric-name {
  display: block;
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--text);
  margin-bottom: 0.2rem;
}

.metric-detail {
  display: block;
  font-size: 0.8125rem;
  color: var(--text);
  line-height: 1.35;
}

.metric-detail-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.45rem;
  margin-bottom: 0.35rem;
}

.metric-detail-row .metric-detail {
  margin-bottom: 0;
  flex: 1;
  min-width: 0;
}

.disk-check-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border: 1px solid var(--border);
  background: var(--surface-elevated);
  color: var(--muted);
  font-size: 0.72rem;
  font-weight: 500;
  padding: 0 0.55rem;
  min-height: 1.75rem;
  line-height: 1;
  border-radius: 6px;
  cursor: pointer;
}

.disk-check-btn:hover:not(:disabled) {
  color: var(--accent);
  border-color: var(--accent);
}

.disk-check-btn:disabled {
  opacity: 0.65;
  cursor: wait;
}

.disk-list {
  list-style: none;
  margin: 0.5rem 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  font-size: var(--text-xs);
}

.disk-list .metric-note {
  display: block;
  margin-top: 0.1rem;
}

.disk-list .disk-unallocated {
  color: var(--warning);
}

.metric-note {
  margin: 0.35rem 0 0;
  font-size: var(--text-xs);
  color: var(--muted);
}

.disk-test-error {
  margin: 0.35rem 0 0;
  font-size: 0.75rem;
  color: var(--danger, #ef4444);
}

.metric-pct {
  color: var(--muted);
  font-weight: 500;
}

.metric-of {
  color: var(--muted);
}

.disk-kind {
  display: inline-block;
  font-size: 0.65rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  padding: 0.1rem 0.35rem;
  margin: 0 0.15rem;
  border-radius: 4px;
  background: var(--accent-muted);
  color: var(--accent);
  vertical-align: middle;
}

.metric-body > .metric-detail {
  margin-bottom: 0.35rem;
}

.metric-bar {
  height: 5px;
  border-radius: 3px;
  background: var(--border);
  overflow: hidden;
}

.bar-fill.mem {
  height: 100%;
  background: var(--success);
  border-radius: 3px;
  transition: width 0.35s ease;
}

.bar-fill.disk-sys {
  height: 100%;
  background: #a78bfa;
  border-radius: 3px;
  transition: width 0.35s ease;
}

.cpu-list {
  list-style: none;
  margin: 0.35rem 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.cpu-list li {
  display: grid;
  grid-template-columns: 3.25rem 1fr 2.25rem;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.75rem;
}

.cpu-label {
  color: var(--muted);
  font-weight: 500;
}

.cpu-track {
  height: 4px;
  border-radius: 2px;
  background: var(--border);
  overflow: hidden;
}

.cpu-fill {
  height: 100%;
  background: var(--accent);
  border-radius: 2px;
  transition: width 0.35s ease;
  min-width: 0;
}

.cpu-pct {
  text-align: right;
  font-variant-numeric: tabular-nums;
  color: var(--text);
}

.chart-wrap {
  margin-bottom: 1.25rem;
  position: relative;
}

.chart-skeleton {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.chart-skeleton-block {
  height: 7.5rem;
  border-radius: 8px;
}

.chart-axis-skel {
  display: flex;
  justify-content: space-between;
}

.skel-table {
  margin: 0.35rem 0 1rem;
}

.skel-table-row {
  margin-bottom: 0.55rem;
}

.cpu-skel {
  margin-top: 0.35rem;
}

.chart-svg {
  width: 100%;
  height: 140px;
  display: block;
  background: var(--bg-subtle);
  border-radius: 8px;
  border: 1px solid var(--border);
}

.grid-line {
  stroke: var(--border);
  stroke-width: 0.5;
  vector-effect: non-scaling-stroke;
}

.line {
  stroke-width: 2;
  vector-effect: non-scaling-stroke;
  stroke-linejoin: round;
  stroke-linecap: round;
}

.line.cpu {
  stroke: var(--accent);
}

.line.mem {
  stroke: var(--success);
}

.chart-axis {
  display: flex;
  justify-content: space-between;
  font-size: 0.68rem;
  color: var(--muted);
  margin-top: 0.25rem;
  padding: 0 0.15rem;
}

.sub-title {
  font-size: 0.88rem;
  font-weight: 600;
  margin: 0 0 0.65rem;
  color: var(--text);
}

.folders-head {
  margin-top: 1.25rem;
}

.sub-note {
  margin-left: 0.35rem;
  font-size: var(--text-xs);
  font-weight: 400;
  color: var(--muted);
}

.containers-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 0.65rem;
}

.containers-head .sub-title {
  margin-bottom: 0;
}

.containers-head-actions {
  display: inline-flex;
  align-items: center;
  gap: 0.65rem;
}

.limit-select-wrap {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  font-size: 0.78rem;
}

.limit-select {
  min-height: var(--control-h-sm, 1.75rem);
  padding: 0 0.45rem;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface-elevated);
  color: var(--text);
  font-size: 0.78rem;
}

.toggle-btn {
  border: 1px solid var(--border);
  background: var(--surface-elevated);
  color: var(--muted);
  font-size: 0.8rem;
  padding: 0.3rem 0.6rem;
  border-radius: 7px;
  cursor: pointer;
}

.toggle-btn:hover {
  color: var(--accent);
  border-color: var(--accent);
}

.containers-table-wrap {
  max-height: 500px;
  overflow: auto;
  margin-bottom: 0.25rem;
}

.th-sort {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  font-weight: 600;
  padding: 0;
  cursor: pointer;
}

.th-sort-num {
  justify-content: flex-end;
  width: 100%;
}

.th-sort:hover {
  color: var(--accent);
}

.th-sort.active {
  color: var(--text);
}

.sort-icons {
  display: inline-flex;
  flex-direction: column;
  gap: 1px;
  width: 0.55rem;
}

.sort-up,
.sort-down {
  display: block;
  width: 0;
  height: 0;
  border-left: 0.22rem solid transparent;
  border-right: 0.22rem solid transparent;
  opacity: 0.35;
}

.sort-up {
  border-bottom: 0.28rem solid currentColor;
}

.sort-down {
  border-top: 0.28rem solid currentColor;
}

.th-sort.active .sort-down {
  opacity: 1;
  color: var(--accent);
}

.bar {
  height: 6px;
  border-radius: 3px;
  background: var(--border);
  overflow: hidden;
}

.disk-table-wrap {
  margin-bottom: 1rem;
}

.stats-table.compact th,
.stats-table.compact td {
  padding: 0.4rem 0.5rem;
  font-size: 0.8125rem;
}

.row-label {
  display: block;
  font-size: 0.72rem;
  color: var(--muted);
  margin-top: 0.1rem;
}

.stats-table .num {
  text-align: right;
  white-space: nowrap;
}

.cname {
  font-size: 0.78rem;
  word-break: break-all;
}

.limit-of {
  color: var(--muted);
  font-size: 0.82rem;
}

.empty {
  font-size: 0.9rem;
  margin: 0.5rem 0;
}

.muted {
  color: var(--muted);
}
</style>
