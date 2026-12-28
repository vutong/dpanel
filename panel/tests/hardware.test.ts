import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installedMemory, parseCpuinfo, physicalDisks } from '../server/utils/hardware'

const GB = 1e9
let sys = ''
const put = (path: string, text = '') => {
  mkdirSync(dirname(join(sys, path)), { recursive: true })
  writeFileSync(join(sys, path), text)
}
const size = (dir: string, bytes: number) => put(`block/${dir}/size`, `${bytes / 512}\n`)

beforeEach(() => {
  sys = mkdtempSync(join(tmpdir(), 'dpanel-sys-'))
})
afterEach(() => rmSync(sys, { recursive: true, force: true }))

const cpu = (n: number, socket: number, core: number, flags = 'fpu') =>
  `processor\t: ${n}\nmodel name\t: AMD Ryzen 7 5800X 8-Core Processor\nphysical id\t: ${socket}\ncore id\t\t: ${core}\nflags\t\t: ${flags}\n`

describe('parseCpuinfo', () => {
  it('separates cores from threads', () => {
    const text = [0, 1, 2, 3].map((n) => cpu(n, 0, n % 2)).join('\n')
    expect(parseCpuinfo(text)).toEqual({
      model: 'AMD Ryzen 7 5800X 8-Core Processor',
      cores: 2,
      threads: 4,
      sockets: 1,
      virtual: false
    })
  })

  it('counts the same core id on two sockets as two cores, and sees a VM', () => {
    const info = parseCpuinfo([cpu(0, 0, 0, 'fpu hypervisor sse'), cpu(1, 1, 0, 'fpu hypervisor sse')].join('\n'))
    expect(info).toMatchObject({ cores: 2, sockets: 2, virtual: true })
  })

  it('does not invent a core count', () => {
    expect(parseCpuinfo('processor\t: 0\nBogoMIPS\t: 50\n\nprocessor\t: 1\n')).toMatchObject({ cores: null, threads: 2 })
    expect(parseCpuinfo('')).toBeNull()
  })
})

describe('installedMemory', () => {
  it('adds the online blocks', async () => {
    put('devices/system/memory/block_size_bytes', '8000000\n')
    for (let i = 0; i < 8; i++) put(`devices/system/memory/memory${i}/online`, i === 7 ? '0\n' : '1\n')
    expect(await installedMemory(sys)).toBe(7 * 0x8000000)
  })
  it('is null when not exposed', async () => {
    expect(await installedMemory(sys)).toBeNull()
  })
})

describe('physicalDisks', () => {
  it('lists every disk at full size and finds LVM space that no volume uses', async () => {
    size('nvme0n1', 1000 * GB)
    put('block/nvme0n1/device/model', 'Samsung SSD 980 PRO 1TB   \n')
    size('nvme0n1/nvme0n1p1', 2 * GB)
    size('nvme0n1/nvme0n1p3', 998 * GB)
    put('block/nvme0n1/nvme0n1p3/holders/dm-0')
    size('dm-0', 100 * GB)
    put('block/dm-0/slaves/nvme0n1p3')
    size('nvme1n1', 2000 * GB)
    size('nvme1n1/nvme1n1p1', 2000 * GB)
    size('loop0', GB)
    size('sda', GB)
    put('block/sda/removable', '1\n')

    const disks = await physicalDisks('nvme0n1', sys)
    expect(disks.map((d) => [d.name, d.kind, d.sizeBytes / GB, d.unallocatedBytes! / GB, d.system])).toEqual([
      ['nvme0n1', 'NVMe', 1000, 898, true],
      ['nvme1n1', 'NVMe', 2000, 0, false]
    ])
    expect(disks[0]!.model).toBe('Samsung SSD 980 PRO 1TB')
  })

  it('looks through encryption, and does not guess for RAID', async () => {
    size('sda', 500 * GB)
    size('sda/sda1', 500 * GB)
    put('block/sda/sda1/holders/dm-0')
    size('dm-0', 500 * GB)
    put('block/dm-0/slaves/sda1')
    put('block/dm-0/holders/dm-1')
    size('dm-1', 200 * GB)
    put('block/dm-1/slaves/dm-0')
    size('sdb', 500 * GB)
    size('sdb/sdb1', 500 * GB)
    put('block/sdb/sdb1/holders/md0')
    size('md0', 500 * GB)
    put('block/md0/slaves/sdb1')
    put('block/md0/slaves/sdc1')
    const [a, b] = await physicalDisks('sda', sys)
    expect(a!.unallocatedBytes).toBe(300 * GB)
    expect(b!.unallocatedBytes).toBeNull()
  })
})
