/** What the server is made of: CPU model / cores, installed RAM, disk type. Read from /proc and /sys. */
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
