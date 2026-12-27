import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clearScanHistory, readScanIndex } from '../server/utils/clamav-scans'

let root = ''
const scans = (name: string) => join(root, 'data', 'panel', 'clamav-scans', name)
const log = (id: string) => join(root, 'logs', 'panel', `clamav-scan-${id}.log`)
const ids = () => readScanIndex().scans.map((s) => s.id)

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'dpanel-s-'))
  process.env.STACK_ROOT = root
  mkdirSync(scans('by-domain'), { recursive: true })
  mkdirSync(join(root, 'logs', 'panel'), { recursive: true })
  mkdirSync(join(root, 'data', 'panel', 'clamav-quarantine'), { recursive: true })
  writeFileSync(join(root, 'data', 'panel', 'clamav-quarantine', 'q.bin'), 'x')
  writeFileSync(join(root, 'data', 'panel', 'security-events.json'), '[1]')
  const list = [
    { id: 'all1', target: 'all', domain: null, status: 'ok' },
    { id: 'a1', target: 'a.com', domain: 'a.com', status: 'ok' },
    { id: 'b1', target: 'b.com', domain: 'b.com', status: 'error' },
    // Just started: counts as running even before its process is visible.
    { id: 'run1', target: 'b.com', domain: 'b.com', status: 'running' }
  ].map((s) => ({ ...s, scanPath: '', startedAt: new Date().toISOString() }))
  writeFileSync(scans('index.json'), JSON.stringify({ scans: list }))
  for (const s of [...list, { id: 'old1' }]) {
    writeFileSync(scans(`${s.id}.json`), JSON.stringify(s))
    writeFileSync(log(s.id), 'log')
  }
  for (const d of ['a.com', 'b.com']) writeFileSync(scans(`by-domain/${d}.json`), '{}')
})

afterEach(() => {
  delete process.env.STACK_ROOT
  rmSync(root, { recursive: true, force: true })
})

describe('clearScanHistory', () => {
  it('clears everything except the running scan, quarantine and events', () => {
    expect(clearScanHistory()).toBe(3)
    expect(ids()).toEqual(['run1'])
    for (const id of ['all1', 'a1', 'b1', 'old1']) {
      expect(existsSync(scans(`${id}.json`))).toBe(false)
      expect(existsSync(log(id))).toBe(false)
    }
    expect(existsSync(scans('run1.json'))).toBe(true)
    expect(existsSync(log('run1'))).toBe(true)
    expect(existsSync(scans('by-domain/a.com.json'))).toBe(false)
    expect(existsSync(join(root, 'data', 'panel', 'clamav-quarantine', 'q.bin'))).toBe(true)
    expect(readFileSync(join(root, 'data', 'panel', 'security-events.json'), 'utf8')).toBe('[1]')
  })

  it('clears one website only', () => {
    expect(clearScanHistory('a.com')).toBe(1)
    expect(ids()).toEqual(['all1', 'b1', 'run1'])
    expect(existsSync(scans('a1.json'))).toBe(false)
    expect(existsSync(scans('b1.json'))).toBe(true)
    expect(existsSync(scans('by-domain/a.com.json'))).toBe(false)
    expect(existsSync(scans('by-domain/b.com.json'))).toBe(true)
  })
})
