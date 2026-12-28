/**
 * Dashboard sampler: reads /proc and cgroup v2 on a timer and keeps the result in memory.
 * Requests never trigger a measurement — they only read `latestStats()` / subscribe to samples —
 * so the load does not depend on how many people watch.
 *
 * Every 1 s while someone watches, every 5 s otherwise (so the chart is ready when it opens).
 * Folder sizes are scanned by the cache-collector (infra/scripts/disk-usage.sh), not here.
 */
import { request } from 'node:http'
import { readFile, readdir, realpath, stat, statfs } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { diskKind, installedMemory, parseCpuinfo, physicalDisks, type CpuInfo, type PhysicalDisk } from './hardware'
import { stackRoot } from './stack'
import {
  containerCpuPercent,
  containerMemUsed,
  cpuBusyPercent,
  parseFlatKey,
  parseMeminfo,
  parseMemoryMax,
  parseProcStat,
  type CpuStat
} from './stats-parse'

export type ContainerStats = {
  name: string
  /** % of one core; null until two samples exist or when the cgroup cannot be read. */
  cpuPercent: number | null
  memUsedBytes: number | null
  /** null = no limit. */
  memLimitBytes: number | null
}

export type DiskStorage = {
  kind: string
  device: string
  readMbps: number | null
  writeMbps: number | null
  probedAt?: string
}

export type DashboardStats = {
  /** Time of the sample (ms). */
  at: number
  host: {
    cpuPercent: number
    cpuCores: { index: number; percent: number }[]
    memUsedBytes: number
    memTotalBytes: number
    /** Installed RAM; null when the kernel does not expose it. */
    memInstalledBytes: number | null
    cpu: CpuInfo | null
    /** Used / size of the filesystem that holds the stack — not of the whole disk, see `disks`. */
    diskUsedBytes: number
    diskTotalBytes: number
    diskKind: string
    disks: PhysicalDisk[]
  }
  disk: {
    /** Folder sizes; bytes null = not measured yet, scannedAt null = first scan has not finished. */
    breakdown: { label: string; path: string; bytes: number | null }[]
    scannedAt: string | null
    scanning: boolean
    storage: DiskStorage | null
  }
  containers: ContainerStats[]
}

export type HistoryPoint = { t: number; cpu: number; mem: number }

const ACTIVE_MS = 1000
const IDLE_MS = 5000
const HISTORY_MS = 5 * 60_000
const SLOW_REFRESH_MS = 10_000
/** While folders are being measured, show each result soon after it is written. */
const SCANNING_REFRESH_MS = 2000
const HARDWARE_REFRESH_MS = 5 * 60_000
const DOCKER_SOCKET = '/var/run/docker.sock'
const CGROUP_ROOT = process.env.DPANEL_CGROUP_ROOT || '/host/cgroup'

type Tracked = {
  id: string
  name: string
  dir: string | null
  usageUsec: number | null
  at: number
}

type Hardware = {
  cpu: CpuInfo | null
  memInstalledBytes: number | null
  systemDisk: string | null
  disks: PhysicalDisk[]
}

type Slow = Pick<DashboardStats, 'disk'> & {
  diskUsedBytes: number
  diskTotalBytes: number
  diskKind: string
  hardware: Hardware
}

let running = false
let timer: ReturnType<typeof setTimeout> | null = null
let sampling = false
let latest: DashboardStats | null = null
let history: HistoryPoint[] = []
let prevCpu: CpuStat | null = null
let lastSampleAt = 0
let lastError = ''
let tracked = new Map<string, Tracked>()
let slow: Slow | null = null
let slowAt = 0
let hardware: Hardware | null = null
let hardwareAt = 0
const listeners = new Set<(s: DashboardStats) => void>()

export function latestStats(): DashboardStats | null {
  return latest
}

export function statsHistory(): HistoryPoint[] {
  return history
}

export function statsWatchers(): number {
  return listeners.size
}

export function subscribeStats(fn: (s: DashboardStats) => void): () => void {
  listeners.add(fn)
  // Coming from the idle pace: do not make the first viewer wait up to 5 s for a fresh sample.
  if (listeners.size === 1 && running && !sampling) {
    schedule(Math.max(0, ACTIVE_MS - (Date.now() - lastSampleAt)))
  }
  return () => {
    listeners.delete(fn)
  }
}

/** Re-read disk type / speed / folder sizes at the next sample (after a disk test). */
export function invalidateSlowStats(): void {
  slowAt = 0
}

export function startStatsSampler(): void {
  if (running) return
  running = true
  schedule(0)
}

export function stopStatsSampler(): void {
  running = false
  if (timer) clearTimeout(timer)
  timer = null
}

function schedule(ms: number): void {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => void tick(), ms)
}

async function tick(): Promise<void> {
  if (sampling) return
  sampling = true
  const started = Date.now()
  try {
    await sample()
    lastError = ''
  } catch (e) {
    // Log a new problem once, not every second.
    const msg = e instanceof Error ? e.message : String(e)
    if (msg !== lastError) console.error(`[stats-sampler] ${msg}`)
    lastError = msg
  } finally {
    sampling = false
  }
  if (!running) return
  // The first % needs two samples: take the second one quickly even when idle.
  const every = listeners.size > 0 || !latest ? ACTIVE_MS : IDLE_MS
  schedule(Math.max(100, every - (Date.now() - started)))
}

async function sample(): Promise<void> {
  if (!slow || Date.now() - slowAt >= (slow.disk.scanning ? SCANNING_REFRESH_MS : SLOW_REFRESH_MS)) {
    const [nextSlow] = await Promise.all([readSlow(), refreshContainers()])
    slow = nextSlow
    slowAt = Date.now()
  }

  const [statText, memText, containers] = await Promise.all([
    readFile('/proc/stat', 'utf8'),
    readFile('/proc/meminfo', 'utf8'),
    sampleContainers()
  ])
  const at = Date.now()
  lastSampleAt = at

  const cpu = parseProcStat(statText)
  const mem = parseMeminfo(memText)
  if (!cpu || !mem) throw new Error('Could not parse /proc/stat or /proc/meminfo')
  const prev = prevCpu
  prevCpu = cpu
  const cpuPercent = cpuBusyPercent(prev?.all, cpu.all)
  if (cpuPercent === null) return

  latest = {
    at,
    host: {
      cpuPercent,
      cpuCores: [...cpu.cores]
        .sort(([a], [b]) => a - b)
        .map(([index, times]) => ({ index, percent: cpuBusyPercent(prev?.cores.get(index), times) ?? 0 })),
      memUsedBytes: mem.used,
      memTotalBytes: mem.total,
      memInstalledBytes: slow.hardware.memInstalledBytes,
      cpu: slow.hardware.cpu,
      diskUsedBytes: slow.diskUsedBytes,
      diskTotalBytes: slow.diskTotalBytes,
      diskKind: slow.diskKind,
      disks: slow.hardware.disks
    },
    disk: slow.disk,
    containers
  }
  history = [
    ...history.filter((p) => p.t > at - HISTORY_MS && p.t < at),
    { t: at, cpu: cpuPercent, mem: Math.round((mem.used / mem.total) * 1000) / 10 }
  ]
  for (const fn of [...listeners]) {
    try {
      fn(latest)
    } catch {
      /* one broken connection must not stop the others */
    }
  }
}

// --- Containers ---

function dockerContainers(): Promise<{ Id: string; Names?: string[] }[]> {
  return new Promise((resolve, reject) => {
    const req = request(
      { socketPath: DOCKER_SOCKET, path: '/containers/json', headers: { Host: 'docker' }, timeout: 5000 },
      (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (c: string) => (body += c))
        res.on('error', reject)
        res.on('end', () => {
          try {
            const rows = JSON.parse(body) as unknown
            if (res.statusCode !== 200 || !Array.isArray(rows)) throw new Error()
            resolve(rows)
          } catch {
            reject(new Error(`Docker API answered ${res.statusCode}`))
          }
        })
      }
    )
    req.on('timeout', () => req.destroy(new Error('Docker API timeout')))
    req.on('error', reject)
    req.end()
  })
}

/** systemd driver (Ubuntu default), then cgroupfs driver. */
async function cgroupDir(id: string): Promise<string | null> {
  for (const dir of [join(CGROUP_ROOT, 'system.slice', `docker-${id}.scope`), join(CGROUP_ROOT, 'docker', id)]) {
    try {
      await stat(join(dir, 'cpu.stat'))
      return dir
    } catch {
      /* try the next layout */
    }
  }
  return null
}

async function refreshContainers(): Promise<void> {
  let rows: { Id: string; Names?: string[] }[]
  try {
    rows = await dockerContainers()
  } catch (e) {
    // Docker restarting: keep the known list; containers that are gone drop out in sampleContainers.
    const msg = e instanceof Error ? e.message : String(e)
    if (!tracked.size) console.error(`[stats-sampler] ${msg}`)
    return
  }
  const next = new Map<string, Tracked>()
  await Promise.all(
    rows.map(async (row) => {
      const known = tracked.get(row.Id)
      const name = (row.Names?.[0] || row.Id.slice(0, 12)).replace(/^\//, '')
      next.set(row.Id, {
        id: row.Id,
        name,
        dir: known?.dir ?? (await cgroupDir(row.Id)),
        usageUsec: known?.usageUsec ?? null,
        at: known?.at ?? 0
      })
    })
  )
  tracked = next
}

async function sampleContainers(): Promise<ContainerStats[]> {
  const out = await Promise.all(
    [...tracked.values()].map(async (c): Promise<ContainerStats | null> => {
      if (!c.dir) return { name: c.name, cpuPercent: null, memUsedBytes: null, memLimitBytes: null }
      try {
        const [cpuStat, current, memStat, max] = await Promise.all(
          ['cpu.stat', 'memory.current', 'memory.stat', 'memory.max'].map((f) => readFile(join(c.dir!, f), 'utf8'))
        )
        const at = Date.now()
        const usage = parseFlatKey(cpuStat!, 'usage_usec')
        const cpuPercent =
          usage !== null && c.usageUsec !== null ? containerCpuPercent(c.usageUsec, usage, at - c.at) : null
        c.usageUsec = usage
        c.at = at
        return {
          name: c.name,
          cpuPercent,
          memUsedBytes: containerMemUsed(Number(current), memStat!),
          memLimitBytes: parseMemoryMax(max!)
        }
      } catch {
        // Stopped since the last listing.
        tracked.delete(c.id)
        return null
      }
    })
  )
  return out
    .filter((c): c is ContainerStats => c !== null)
    .sort((a, b) => (b.memUsedBytes ?? 0) - (a.memUsedBytes ?? 0))
}

// --- Disk (slow-changing) ---

async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch {
    return null
  }
}

/** Physical disk behind a path, through partitions and LVM / dm-crypt. */
async function blockDevice(path: string): Promise<string | null> {
  try {
    const dev = (await stat(path, { bigint: true })).dev
    const major = ((dev >> 8n) & 0xfffn) | ((dev >> 32n) & ~0xfffn)
    const minor = (dev & 0xffn) | ((dev >> 12n) & ~0xffn)
    let dir = await realpath(`/sys/dev/block/${major}:${minor}`)
    for (let depth = 0; depth < 8; depth++) {
      if (await stat(join(dir, 'partition')).catch(() => null)) {
        dir = dirname(dir)
        continue
      }
      const slave = (await readdir(join(dir, 'slaves')).catch(() => []))[0]
      if (!slave) break
      dir = await realpath(`/sys/class/block/${slave}`)
    }
    return basename(dir)
  } catch {
    return null
  }
}

async function readHardware(): Promise<Hardware> {
  if (hardware && Date.now() - hardwareAt < HARDWARE_REFRESH_MS) return hardware
  const systemDisk = await blockDevice(stackRoot())
  const [cpuinfo, memInstalledBytes, disks] = await Promise.all([
    readFile('/proc/cpuinfo', 'utf8').catch(() => ''),
    installedMemory(),
    physicalDisks(systemDisk)
  ])
  hardware = { cpu: parseCpuinfo(cpuinfo), memInstalledBytes, systemDisk, disks }
  hardwareAt = Date.now()
  return hardware
}

const KIND_LABELS: Record<string, string> = { hdd: 'HDD', ssd: 'SSD', nvme: 'NVMe' }

async function readSlow(): Promise<Slow> {
  const root = stackRoot()
  const [fs, usage, probe, hw] = await Promise.all([
    statfs(root),
    readJson<{ updatedAt?: string; data?: Partial<DashboardStats['disk']> }>(
      join(root, 'data', 'panel', 'cache', 'disk-usage.json')
    ),
    readJson<Partial<DiskStorage> & { ok?: boolean }>(join(root, 'data', 'panel', 'disk-probe-cache.json')),
    readHardware()
  ])
  // A probe without a measured speed says nothing more than /sys does.
  const measured = probe?.ok && (probe.readMbps != null || probe.writeMbps != null) ? probe : null
  const breakdown = usage?.data?.breakdown
  return {
    diskUsedBytes: (fs.blocks - fs.bfree) * fs.bsize,
    diskTotalBytes: fs.blocks * fs.bsize,
    diskKind:
      KIND_LABELS[measured?.kind || ''] || (hw.systemDisk ? await diskKind(hw.systemDisk) : 'Disk'),
    hardware: hw,
    disk: {
      breakdown: Array.isArray(breakdown) ? breakdown : [],
      // Files written before `scanning` existed hold one finished scan.
      scannedAt: usage?.data?.scannedAt ?? (usage?.data?.scanning === undefined ? usage?.updatedAt || null : null),
      scanning: usage?.data?.scanning === true,
      storage: measured
        ? {
            kind: measured.kind || 'unknown',
            device: measured.device || '',
            readMbps: measured.readMbps ?? null,
            writeMbps: measured.writeMbps ?? null,
            probedAt: measured.probedAt
          }
        : null
    }
  }
}
