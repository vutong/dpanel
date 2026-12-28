import { describe, expect, it } from 'vitest'
import {
  containerCpuPercent,
  containerMemUsed,
  cpuBusyPercent,
  parseFlatKey,
  parseMeminfo,
  parseMemoryMax,
  parseProcStat
} from '../server/utils/stats-parse'

const stat = (all: string, c0: string, c1: string) => `cpu  ${all}\ncpu0 ${c0}\ncpu1 ${c1}\nintr 123 4 5\nctxt 9\n`

describe('host cpu', () => {
  it('measures busy time between two samples, per core and in total', () => {
    const a = parseProcStat(stat('100 0 100 800 0 0 0 0 0 0', '50 0 50 400 0 0 0 0 0 0', '50 0 50 400 0 0 0 0 0 0'))!
    const b = parseProcStat(stat('200 0 100 900 0 0 0 0 0 0', '150 0 50 400 0 0 0 0 0 0', '50 0 50 500 0 0 0 0 0 0'))!
    expect(cpuBusyPercent(a.all, b.all)).toBe(50)
    expect(cpuBusyPercent(a.cores.get(0), b.cores.get(0)!)).toBe(100)
    expect(cpuBusyPercent(a.cores.get(1), b.cores.get(1)!)).toBe(0)
  })

  it('counts waiting for disk as idle, unlike the load average', () => {
    const a = parseProcStat('cpu  0 0 0 0 0 0 0 0 0 0\n')!
    const b = parseProcStat('cpu  10 0 0 40 50 0 0 0 0 0\n')!
    expect(cpuBusyPercent(a.all, b.all)).toBe(10)
  })

  it('does not count guest time twice', () => {
    expect(parseProcStat('cpu  100 0 0 100 0 0 0 0 100 0\n')!.all.total).toBe(200)
  })

  it('has no value without a previous sample or elapsed time', () => {
    const a = parseProcStat('cpu  1 1 1 1 1 1 1 1\n')!
    expect(cpuBusyPercent(undefined, a.all)).toBeNull()
    expect(cpuBusyPercent(a.all, a.all)).toBeNull()
    expect(parseProcStat('garbage')).toBeNull()
  })
})

describe('memory', () => {
  it('uses MemAvailable', () => {
    expect(parseMeminfo('MemTotal:       1000 kB\nMemFree:         100 kB\nMemAvailable:    600 kB\n')).toEqual({
      total: 1000 * 1024,
      used: 400 * 1024
    })
  })

  it('reads container usage without droppable cache, in exact bytes', () => {
    expect(containerMemUsed(1000, 'anon 500\ninactive_file 300\nactive_file 5\n')).toBe(700)
    expect(containerMemUsed(100, 'inactive_file 300\n')).toBe(100)
  })

  it('treats "max" as no limit', () => {
    expect(parseMemoryMax('max\n')).toBeNull()
    expect(parseMemoryMax('268435456\n')).toBe(268435456)
  })
})

describe('container cpu', () => {
  it('is % of one core over the real elapsed time', () => {
    expect(containerCpuPercent(1_000_000, 1_500_000, 1000)).toBe(50)
    expect(containerCpuPercent(0, 4_000_000, 2000)).toBe(200)
    expect(containerCpuPercent(5, 1, 1000)).toBeNull()
  })

  it('reads usage_usec only', () => {
    expect(parseFlatKey('usage_usec 123\nuser_usec 100\n', 'usage_usec')).toBe(123)
    expect(parseFlatKey('user_usec 100\n', 'usage_usec')).toBeNull()
  })
})
