import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { diskKind, installedMemory, parseCpuinfo } from '../server/utils/hardware'

let sys = ''
const put = (path: string, text = '') => {
  mkdirSync(dirname(join(sys, path)), { recursive: true })
  writeFileSync(join(sys, path), text)
}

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

describe('diskKind', () => {
  it('uses the name, then the rotational flag, which virtual disks get wrong', async () => {
    put('block/sda/queue/rotational', '0\n')
    put('block/sdb/queue/rotational', '1\n')
    put('block/vda/queue/rotational', '1\n')
    const kinds = await Promise.all(['nvme0n1', 'sda', 'sdb', 'vda', 'sdz'].map((n) => diskKind(n, sys)))
    expect(kinds).toEqual(['NVMe', 'SSD', 'HDD', 'Disk', 'Disk'])
  })
})
