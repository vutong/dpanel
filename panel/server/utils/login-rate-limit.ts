import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { H3Event } from 'h3'
import { getRequestIP, setHeader } from 'h3'
import { stackRoot } from './stack'

const WINDOW_MS = 15 * 60 * 1000
const MAX_FAILURES = 5
const MAX_FAILURES_EMAIL = 10
const LOCK_MS = 15 * 60 * 1000

type AttemptRecord = {
  failures: number[]
  lockedUntil: number | null
}

type Store = Record<string, AttemptRecord>

function storePath(): string {
  return join(stackRoot(), 'data', 'panel', 'login-attempts.json')
}

function ensureStore(): void {
  const dir = join(stackRoot(), 'data', 'panel')
  mkdirSync(dir, { recursive: true })
  if (!existsSync(storePath())) {
    writeFileSync(storePath(), '{}\n', 'utf8')
  }
}

function readStore(): Store {
  ensureStore()
  try {
    return JSON.parse(readFileSync(storePath(), 'utf8')) as Store
  } catch {
    return {}
  }
}

function writeStore(store: Store): void {
  ensureStore()
  writeFileSync(storePath(), `${JSON.stringify(store)}\n`, 'utf8')
}

function clientIp(event: H3Event): string {
  return getRequestIP(event, { xForwardedFor: true }) || 'unknown'
}

function pruneFailures(failures: number[], now: number): number[] {
  return failures.filter((t) => now - t < WINDOW_MS)
}

/** Rate-limit buckets: per IP, plus per account e-mail (slower brute force spread over many IPs). */
function bucketKeys(event: H3Event, email?: string): Array<{ key: string; max: number }> {
  const keys = [{ key: clientIp(event), max: MAX_FAILURES }]
  const e = String(email || '').trim().toLowerCase()
  if (e) keys.push({ key: `email:${e}`, max: MAX_FAILURES_EMAIL })
  return keys
}

function throwLocked(event: H3Event, retrySec: number): never {
  setHeader(event, 'Retry-After', String(retrySec))
  throw createError({
    statusCode: 429,
    statusMessage: 'Too many failed login attempts — try again later'
  })
}

/** Throws 429 if the IP (or the account e-mail) is locked or over its failure budget. */
export function assertLoginAllowed(event: H3Event, email?: string): string {
  const now = Date.now()
  const store = readStore()
  let dirty = false
  for (const { key, max } of bucketKeys(event, email)) {
    const rec = store[key]
    if (!rec) continue
    if (rec.lockedUntil != null && rec.lockedUntil > now) {
      throwLocked(event, Math.ceil((rec.lockedUntil - now) / 1000))
    }
    rec.failures = pruneFailures(rec.failures, now)
    if (rec.failures.length >= max) {
      rec.lockedUntil = now + LOCK_MS
      store[key] = rec
      writeStore(store)
      throwLocked(event, Math.ceil(LOCK_MS / 1000))
    }
    store[key] = rec
    dirty = true
  }
  if (dirty) writeStore(store)
  return clientIp(event)
}

export function recordLoginFailure(event: H3Event, email?: string): void {
  const now = Date.now()
  const store = readStore()
  for (const { key, max } of bucketKeys(event, email)) {
    const rec = store[key] || { failures: [], lockedUntil: null }
    rec.failures = pruneFailures(rec.failures, now)
    rec.failures.push(now)
    if (rec.failures.length >= max) {
      rec.lockedUntil = now + LOCK_MS
    }
    store[key] = rec
  }
  writeStore(store)
}

export function clearLoginFailures(event: H3Event, email?: string): void {
  const store = readStore()
  let dirty = false
  for (const { key } of bucketKeys(event, email)) {
    if (store[key]) {
      delete store[key]
      dirty = true
    }
  }
  if (dirty) writeStore(store)
}

export function isLoginLocked(event: H3Event): boolean {
  const ip = clientIp(event)
  const now = Date.now()
  const store = readStore()
  const rec = store[ip]
  if (!rec) return false
  if (rec.lockedUntil != null && rec.lockedUntil > now) return true
  rec.failures = pruneFailures(rec.failures, now)
  return rec.failures.length >= MAX_FAILURES
}
