/** Pure parsers for the dashboard sampler (/proc and cgroup v2 text). No I/O here — see tests/stats-parse.test.ts. */

export type CpuTimes = { idle: number; total: number }
export type CpuStat = { all: CpuTimes; cores: Map<number, CpuTimes> }

/** /proc/stat → counters for the whole host and for each core. guest time is already part of user. */
export function parseProcStat(text: string): CpuStat | null {
  let all: CpuTimes | null = null
  const cores = new Map<number, CpuTimes>()
  for (const line of text.split('\n')) {
    const m = /^cpu(\d*)\s+(.+)$/.exec(line)
    if (!m) continue
    // user nice system idle iowait irq softirq steal
    const v = m[2]!.trim().split(/\s+/).slice(0, 8).map(Number)
    if (v.length < 4 || v.some((n) => !Number.isFinite(n))) continue
    const times = { idle: v[3]! + (v[4] ?? 0), total: v.reduce((a, b) => a + b, 0) }
    if (m[1] === '') all = times
    else cores.set(Number(m[1]), times)
  }
  return all ? { all, cores } : null
}

/** Busy % between two samples; null when no time passed (nothing to compare). */
export function cpuBusyPercent(prev: CpuTimes | undefined, cur: CpuTimes): number | null {
  if (!prev) return null
  const total = cur.total - prev.total
  if (total <= 0) return null
  // iowait may go backwards on some kernels: clamp.
  const busy = 1 - (cur.idle - prev.idle) / total
  return round1(Math.max(0, Math.min(1, busy)) * 100)
}

export function parseMeminfo(text: string): { total: number; used: number } | null {
  const kb = (key: string) => {
    const m = new RegExp(`^${key}:\\s+(\\d+)`, 'm').exec(text)
    return m ? Number(m[1]) * 1024 : null
  }
  const total = kb('MemTotal')
  if (!total) return null
  const available = kb('MemAvailable') ?? kb('MemFree') ?? 0
  return { total, used: Math.max(0, total - available) }
}

/** One "key value" number from cpu.stat / memory.stat. */
export function parseFlatKey(text: string, key: string): number | null {
  const m = new RegExp(`^${key} (\\d+)$`, 'm').exec(text)
  return m ? Number(m[1]) : null
}

/** memory.max: bytes, or null for "max" (no limit). */
export function parseMemoryMax(text: string): number | null {
  const n = Number(text.trim())
  return Number.isFinite(n) && n > 0 ? n : null
}

/** Same definition as `docker stats`: page cache that can be dropped is not counted. */
export function containerMemUsed(current: number, memoryStat: string): number {
  const inactive = parseFlatKey(memoryStat, 'inactive_file') ?? 0
  return inactive < current ? current - inactive : current
}

/** Container CPU as % of one core (like `docker stats`): 200 = two full cores. */
export function containerCpuPercent(prevUsec: number, curUsec: number, elapsedMs: number): number | null {
  if (elapsedMs <= 0 || curUsec < prevUsec) return null
  return Math.round(((curUsec - prevUsec) / (elapsedMs * 1000)) * 10000) / 100
}

export function round1(n: number): number {
  return Math.round(n * 10) / 10
}
