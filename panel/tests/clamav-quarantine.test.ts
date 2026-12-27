import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  deleteQuarantined,
  hitStates,
  listQuarantine,
  quarantineHit,
  restoreQuarantined,
  threatOf,
  viewHit,
  viewQuarantined
} from '../server/utils/clamav-quarantine'

const SCAN = 'scan-1'
const BAD = '/opt/stack/apps/a.com/up/bad.php'
const VOL = '/opt/stack/data/sites/b-com/volumes/x.php'
let root = ''

const at = (p: string) => join(root, ...p.replace('/opt/stack/', '').split('/'))

function put(p: string, text: string) {
  mkdirSync(dirname(at(p)), { recursive: true })
  writeFileSync(at(p), text)
}

function scanWith(paths: string[]) {
  const dir = join(root, 'data', 'panel', 'clamav-scans')
  mkdirSync(dir, { recursive: true })
  const infected = paths.map((path) => ({ path, domain: 'a.com', relPath: path, line: `${path}: Php.Test-1 FOUND` }))
  writeFileSync(
    join(dir, `${SCAN}.json`),
    JSON.stringify({ id: SCAN, status: 'ok', startedAt: '2020-01-01T00:00:00Z', infected })
  )
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'dpanel-q-'))
  process.env.STACK_ROOT = root
  process.env.PANEL_DOMAIN = 'panel.test'
  put(BAD, '<?php evil();')
  put(VOL, 'vol')
  scanWith([BAD, VOL])
})

afterEach(() => {
  delete process.env.STACK_ROOT
  delete process.env.PANEL_DOMAIN
  rmSync(root, { recursive: true, force: true })
})

describe('ClamAV quarantine', () => {
  it('reads the threat name', () => {
    expect(threatOf(`${BAD}: Eicar-Test-Signature FOUND`)).toBe('Eicar-Test-Signature')
  })

  it('moves a file away and restores it unchanged', async () => {
    const item = await quarantineHit(SCAN, BAD, 'me@test')
    expect(existsSync(at(BAD))).toBe(false)
    expect(item.threat).toBe('Php.Test-1')
    expect(await hitStates(SCAN)).toEqual({ [BAD]: 'quarantined', [VOL]: 'present' })
    expect((await viewQuarantined(item.id)).content).toBe('<?php evil();')

    await restoreQuarantined(item.id)
    expect(readFileSync(at(BAD), 'utf8')).toBe('<?php evil();')
    expect(await listQuarantine()).toEqual([])
    expect((await hitStates(SCAN))[BAD]).toBe('present')
  })

  it('handles site volumes and permanent delete', async () => {
    const item = await quarantineHit(SCAN, VOL, 'me@test')
    await deleteQuarantined(item.id)
    expect(await listQuarantine()).toEqual([])
    expect((await hitStates(SCAN))[VOL]).toBe('missing')
    await expect(restoreQuarantined(item.id)).rejects.toThrow('Not in quarantine')
  })

  it('never overwrites a file on restore', async () => {
    const item = await quarantineHit(SCAN, BAD, 'me@test')
    put(BAD, 'clean')
    await expect(restoreQuarantined(item.id)).rejects.toThrow('exists again')
    expect(readFileSync(at(BAD), 'utf8')).toBe('clean')
    expect(await listQuarantine()).toHaveLength(1)
    expect((await hitStates(SCAN))[BAD]).toBe('present')
  })

  it('only touches files listed in the scan, inside the website folders', async () => {
    put('/opt/stack/apps/a.com/ok.php', 'ok')
    await expect(quarantineHit(SCAN, '/opt/stack/apps/a.com/ok.php', 'x')).rejects.toThrow('not in the scan')
    writeFileSync(join(root, '.env'), 'SECRET=1')
    const evil = ['/opt/stack/.env', '/opt/stack/apps/../.env', '/opt/stack/apps/panel.test/.output/server.mjs']
    scanWith(evil)
    for (const p of evil) {
      await expect(quarantineHit(SCAN, p, 'x')).rejects.toThrow()
      await expect(viewHit(SCAN, p)).rejects.toThrow()
    }
    expect(existsSync(join(root, '.env'))).toBe(true)
    await expect(viewQuarantined('../../../.env')).rejects.toThrow('Invalid quarantine id')
  })

  it('refuses a folder that became a link after the scan', async () => {
    const outside = join(root, 'outside')
    renameSync(dirname(at(BAD)), outside)
    symlinkSync(outside, dirname(at(BAD)), 'junction')
    await expect(quarantineHit(SCAN, BAD, 'x')).rejects.toThrow('replaced by a link')
    await expect(viewHit(SCAN, BAD)).rejects.toThrow('replaced by a link')
    expect(existsSync(join(outside, 'bad.php'))).toBe(true)
  })

  it('shows text, cuts long files and does not print binary ones', async () => {
    put(BAD, 'a'.repeat(300 * 1024))
    const long = await viewHit(SCAN, BAD)
    expect(long.truncated).toBe(true)
    expect(long.content).toHaveLength(256 * 1024)
    put(BAD, 'MZ\0\0')
    expect(await viewHit(SCAN, BAD)).toMatchObject({ binary: true, content: '', size: 4 })
  })
})
