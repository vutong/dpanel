/** What the server is made of: CPU model / cores, installed RAM, physical disks. Read from /proc and /sys. */
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'

export type CpuInfo = {
  model: string | null
  /** Physical cores; null when the kernel does not say (some ARM boards). */
  cores: number | null
  threads: number
  sockets: number
  virtual: boolean
}

export type PhysicalDisk = {
  name: string
  model: string | null
  kind: string
  sizeBytes: number
  /** Space in no partition / no LVM volume. null = layout not understood (RAID, several disks in one volume). */
  unallocatedBytes: number | null
  /** Holds the stack folder. */
  system: boolean
}

export function parseCpuinfo(text: string): CpuInfo | null {
  const blocks = text.split(/\n\s*\n/).filter((b) => /^processor\s*:/m.test(b))
  if (!blocks.length) return null
  const field = (block: string, key: string) =>
    new RegExp(`^${key}\\s*:\\s*(.*)$`, 'm').exec(block)?.[1]?.trim() || null
  const sockets = new Set<string>()
  const cores = new Set<string>()
  let known = true
  for (const b of blocks) {
    const socket = field(b, 'physical id')
    const core = field(b, 'core id')
    if (socket === null || core === null) known = false
    sockets.add(socket ?? '0')
    cores.add(`${socket}:${core}`)
  }
  return {
    model: field(blocks[0]!, 'model name'),
    cores: known ? cores.size : null,
    threads: blocks.length,
    sockets: sockets.size,
    virtual: /^flags\s*:.*\bhypervisor\b/m.test(text)
  }
}

const read = (path: string) =>
  readFile(path, 'utf8').then(
    (s) => s.trim(),
    () => null
  )
const list = (path: string) => readdir(path).catch(() => [] as string[])

/** Installed RAM. MemTotal is smaller: the kernel and firmware keep a part. null when not exposed. */
export async function installedMemory(sysRoot = '/sys'): Promise<number | null> {
  const dir = join(sysRoot, 'devices/system/memory')
  const block = parseInt((await read(join(dir, 'block_size_bytes'))) || '', 16)
  if (!block) return null
  const blocks = (await list(dir)).filter((n) => /^memory\d+$/.test(n))
  const online = await Promise.all(blocks.map((n) => read(join(dir, n, 'online'))))
  const count = online.filter((v) => v === '1').length
  return count ? count * block : null
}

export async function diskKind(name: string, sysRoot = '/sys'): Promise<string> {
  if (name.startsWith('nvme')) return 'NVMe'
  if (name.startsWith('mmcblk')) return 'SD'
  const rotational = await read(join(sysRoot, 'block', name, 'queue/rotational'))
  if (rotational === '0') return 'SSD'
  // Virtual disks often report "rotational" whatever the real disk is.
  if (rotational === '1' && !/^x?vd/.test(name)) return 'HDD'
  return 'Disk'
}

// Sizes in /sys are always in 512-byte sectors.
async function sizeOf(dir: string): Promise<number> {
  return Number((await read(join(dir, 'size'))) || 0) * 512
}

/** Free space below a partition or volume: LVM volume group space given to no volume. */
async function unusedInHolders(dir: string, sysRoot: string, depth = 0): Promise<number | null> {
  const holders = await list(join(dir, 'holders'))
  if (!holders.length || depth > 4) return 0
  let used = 0
  let below = 0
  for (const h of holders) {
    const hDir = join(sysRoot, 'block', h)
    // A volume spread over several disks cannot be attributed to one of them.
    if ((await list(join(hDir, 'slaves'))).length !== 1) return null
    const inner = await unusedInHolders(hDir, sysRoot, depth + 1)
    if (inner === null) return null
    used += await sizeOf(hDir)
    below += inner
  }
  return Math.max(0, (await sizeOf(dir)) - used) + below
}

export async function physicalDisks(systemDisk: string | null, sysRoot = '/sys'): Promise<PhysicalDisk[]> {
  const names = (await list(join(sysRoot, 'block'))).filter(
    (n) => /^(nvme\d+n\d+|sd[a-z]+|x?vd[a-z]+|hd[a-z]+|mmcblk\d+)$/.test(n)
  )
  const disks = await Promise.all(
    names.map(async (name): Promise<PhysicalDisk | null> => {
      const dir = join(sysRoot, 'block', name)
      const [sizeBytes, removable] = await Promise.all([sizeOf(dir), read(join(dir, 'removable'))])
      // Empty card reader, USB stick.
      if (!sizeBytes || removable === '1') return null
      const parts = (await list(dir)).filter((n) => n.startsWith(name))
      let unallocatedBytes: number | null
      if (parts.length) {
        const sizes = await Promise.all(parts.map((p) => sizeOf(join(dir, p))))
        const inner = await Promise.all(parts.map((p) => unusedInHolders(join(dir, p), sysRoot)))
        unallocatedBytes = inner.includes(null)
          ? null
          : Math.max(0, sizeBytes - sizes.reduce((a, b) => a + b, 0)) + inner.reduce<number>((a, b) => a + b!, 0)
      } else {
        // No partition table: formatted or given to LVM as a whole (or blank — cannot be told apart).
        unallocatedBytes = await unusedInHolders(dir, sysRoot)
      }
      return {
        name,
        model: await read(join(dir, 'device/model')),
        kind: await diskKind(name, sysRoot),
        sizeBytes,
        unallocatedBytes,
        system: name === systemDisk
      }
    })
  )
  return disks
    .filter((d): d is PhysicalDisk => d !== null)
    .sort((a, b) => Number(b.system) - Number(a.system) || a.name.localeCompare(b.name))
}
