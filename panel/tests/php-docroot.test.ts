import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { phpPresetPlan, type PlanInput } from '../server/utils/runtime/plan'

const dirs: string[] = []

function repo(files: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'dpanel-php-'))
  dirs.push(dir)
  for (const f of files) {
    const abs = join(dir, f)
    if (f.endsWith('/')) {
      mkdirSync(abs, { recursive: true })
    } else {
      mkdirSync(join(abs, '..'), { recursive: true })
      writeFileSync(abs, '<?php')
    }
  }
  return dir
}

function input(appDir: string): PlanInput {
  return {
    domain: 'example.com',
    slug: 'example-com',
    nameSlug: 'example-com',
    stackRoot: '/opt/stack',
    appDir,
    release: '20261220-140000-abc1234',
    commit: 'abc1234',
    tag: null,
    ceiling: { memoryMb: 1024, cpuLimit: 1 },
    now: new Date('2026-12-20T14:00:00Z')
  }
}

function docRoot(files: string[]): string | undefined {
  const r = phpPresetPlan(input(repo(files)))
  if (!r.ok) throw new Error(JSON.stringify(r.errors))
  return r.plan.phpDocRoot
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('PHP document root', () => {
  it('Laravel (public/index.php) → public', () => {
    expect(docRoot(['composer.json', 'public/index.php'])).toBe('public')
  })
  it('WordPress / plain PHP without public/ → repository root', () => {
    expect(docRoot(['index.php', 'wp-content/'])).toBe('.')
  })
  it('empty public/ next to index.php at the root → repository root', () => {
    expect(docRoot(['index.php', 'public/'])).toBe('.')
  })
  it('public/ without index.php and nothing at the root → public', () => {
    expect(docRoot(['public/'])).toBe('public')
  })
  it('public/index.php wins over index.php at the root', () => {
    expect(docRoot(['index.php', 'public/index.php'])).toBe('public')
  })
})
