import { execFile, spawn, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { promisify } from 'node:util'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setCacheOpRunning } from './cache-meta'
import { writeRegistryAtomic } from './cache-store'

const execFileAsync = promisify(execFile)

const PROCESS_ALIVE_TTL_MS = 2000
const processAliveCache = new Map<string, { at: number; alive: boolean }>()

async function bashAliveCheck(script: string, timeoutMs = 8000): Promise<boolean> {
  try {
    await execFileAsync('bash', ['-lc', script], { timeout: timeoutMs, encoding: 'utf8' })
    return true
  } catch {
    return false
  }
}

async function cachedProcessAlive(key: string, check: () => Promise<boolean>): Promise<boolean> {
  const hit = processAliveCache.get(key)
  if (hit && Date.now() - hit.at < PROCESS_ALIVE_TTL_MS) {
    return hit.alive
  }
  const alive = await check()
  processAliveCache.set(key, { at: Date.now(), alive })
  return alive
}

export function stackRoot(): string {
  return process.env.STACK_ROOT || '/opt/stack'
}

export function scriptPath(name: string): string {
  return join(stackRoot(), 'infra', 'scripts', name)
}

/** Extract human-readable error from bash script stderr/stdout (incl. JSON die lines). */
export function scriptErrorMessage(err: unknown): string {
  if (!err || typeof err !== 'object') {
    return 'Script failed'
  }
  const e = err as {
    message?: string
    stderr?: string | Buffer
    stdout?: string | Buffer
  }
  const blob = [String(e.stdout || ''), String(e.stderr || '')].filter(Boolean).join('\n')
  const jsonLines = blob
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('{'))
  const last = jsonLines[jsonLines.length - 1]
  if (last) {
    try {
      const j = JSON.parse(last) as { error?: string; ok?: boolean }
      if (j.error) return j.error
    } catch {
      /* ignore */
    }
  }
  const lines = blob
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('['))
  const tail = lines.slice(-8).join(' — ')
  if (tail) return tail.slice(0, 2000)
  return (e.message || 'Script failed').replace(/^Command failed:.*\n?/i, '').trim() || 'Script failed'
}

function siteLogBasename(domain: string, op: string): string {
  const slug = domain.replace(/\./g, '-').replace(/[^a-zA-Z0-9-]/g, '')
  return `site-${op}-${slug}.log`
}

export type SiteOpKind = 'deploy' | 'rollback' | 'fix-permissions' | 'create'

export const SITE_OP_KINDS: readonly SiteOpKind[] = ['deploy', 'rollback', 'fix-permissions', 'create']

export function isSiteOpKind(v: unknown): v is SiteOpKind {
  return typeof v === 'string' && (SITE_OP_KINDS as readonly string[]).includes(v)
}

/** Script names whose running process means "this site has an op in flight". */
const SITE_OP_SCRIPTS = 'site-(deploy|rollback|git-sync|fix-permissions|create)\\.sh'

/** Domains whose deploy pipeline runs in this panel process (before/around the shell script). */
const inProcessOps = new Set<string>()

export function markInProcessOp(domain: string, active: boolean): void {
  if (active) inProcessOps.add(domain)
  else inProcessOps.delete(domain)
}

export function hasInProcessOp(domain: string): boolean {
  return inProcessOps.has(domain)
}

/** Log sources for the site log viewer (Eye). */
export type SiteLogKind = SiteOpKind | 'container'

/** apps/<domain>/ — site code (git checkout or uploaded files). */
export function siteAppDir(domain: string): string {
  return join(stackRoot(), 'apps', domain)
}

export function domainSlug(domain: string): string {
  return domain.replace(/\./g, '-').replace(/[^a-zA-Z0-9-]/g, '')
}

/** Cron output of a site, written by infra/scripts/scheduler.py (rotated at 5 MB). */
export function siteCronLogPath(domain: string): string {
  return join(stackRoot(), 'logs', 'sites', domainSlug(domain), 'cron.log')
}

export function siteOpLogPath(domain: string, op: Exclude<SiteLogKind, 'container'>): string {
  const slug = domainSlug(domain)
  const base = join(stackRoot(), 'logs', 'node')
  if (op === 'create') {
    return join(base, `site-create-${slug}.log`)
  }
  return join(base, `site-${op}-${slug}.log`)
}

export type SystemOp = 'update' | 'rollback'

export type SystemUpdateStatus = {
  op?: SystemOp
  status: 'none' | 'running' | 'ok' | 'error'
  message?: string
  updatedAt?: string
}

/**
 * Start a fix-permissions / create op: force-kill a prior run of the same script, drop the
 * site-ops lock, reset the log. Deploy / rollback use beginRuntimeOp (they never kill).
 */
export function beginSiteOp(domain: string, op: SiteOpKind, message: string): void {
  const safeDomain = domain.replace(/[^a-zA-Z0-9.-]/g, '')
  // Kill an in-flight fix-permissions / create for this site.
  spawnSync(
    'bash',
    [
      '-lc',
      [
        `pkill -9 -f 'site-fix-permissions\\.sh ${safeDomain}' 2>/dev/null || true`,
        `pkill -9 -f 'site-create\\.sh ${safeDomain}' 2>/dev/null || true`,
        'sleep 0.2'
      ].join('; ')
    ],
    { timeout: 12_000, encoding: 'utf8' }
  )

  try {
    rmSync(join(stackRoot(), 'data', 'panel', '.site-ops.lock'), { recursive: true, force: true })
  } catch {
    /* ignore */
  }

  const logPath = siteOpLogPath(domain, op)
  mkdirSync(dirname(logPath), { recursive: true })
  writeFileSync(logPath, '', 'utf8')

  writeSiteOpStatus(domain, op, 'running', message)
  void setCacheOpRunning(true)
}

export function systemUpdateLogPath(): string {
  return join(stackRoot(), 'logs', 'panel', 'dpanel-update.log')
}

export function systemUpdateStatusPath(): string {
  return join(stackRoot(), 'data', 'panel', 'system-update.json')
}

export function systemUpdateLockPath(): string {
  return join(stackRoot(), 'data', 'panel', '.update-lock')
}

/** True if a panel/system update process (or its docker runner) looks alive. */
export async function isSystemUpdateProcessAlive(): Promise<boolean> {
  return cachedProcessAlive('system-update', () =>
    bashAliveCheck(
      [
        "pgrep -af 'panel-update\\.sh' >/dev/null 2>&1",
        "|| pgrep -af 'panel-rollback\\.sh' >/dev/null 2>&1",
        "|| pgrep -af 'infra/scripts/update\\.sh' >/dev/null 2>&1",
        // The host runner is a container; `.sh` escaped so pgrep never matches this check itself.
        "|| docker ps --no-trunc --format '{{.Command}}' 2>/dev/null | grep -qE 'panel-(update|rollback)-host'"
      ].join(' ')
    )
  )
}

/** The update / rollback in progress (status file says running and its process is alive). */
export async function runningSystemOp(): Promise<SystemOp | null> {
  try {
    const s = JSON.parse(await readFile(systemUpdateStatusPath(), 'utf8')) as SystemUpdateStatus
    if (s.status !== 'running') return null
    const freshMs = Date.now() - Date.parse(s.updatedAt || '')
    // Just started: the process may not be visible yet.
    if (freshMs < 10_000 || (await isSystemUpdateProcessAlive())) return s.op || 'update'
  } catch {
    /* no status file */
  }
  return null
}

/**
 * Force-restart a UI-triggered dpanel update: kill any in-flight job, drop lock, clear log.
 */
export function beginSystemUpdate(message: string, op: SystemOp = 'update'): void {
  spawnSync(
    'bash',
    [
      '-lc',
      [
        "pkill -9 -f 'infra/scripts/panel-update\\.sh' 2>/dev/null || true",
        "pkill -9 -f 'infra/scripts/panel-update-host\\.sh' 2>/dev/null || true",
        "pkill -9 -f 'infra/scripts/update\\.sh' 2>/dev/null || true",
        // Alpine chroot runner from panel-update.sh
        `for id in $(docker ps -q 2>/dev/null); do
           cmd=$(docker inspect -f '{{json .Config.Cmd}}' "$id" 2>/dev/null || true)
           echo "$cmd" | grep -q 'panel-update-host' && docker kill "$id" 2>/dev/null || true
         done`,
        'sleep 0.3'
      ].join('; ')
    ],
    { timeout: 20_000, encoding: 'utf8' }
  )

  try {
    rmSync(systemUpdateLockPath(), { recursive: true, force: true })
  } catch {
    /* ignore */
  }

  // Create lock immediately so status polls don't treat the spawn gap as "stuck".
  try {
    mkdirSync(systemUpdateLockPath())
  } catch {
    /* race with panel-update.sh — fine */
  }

  const logPath = systemUpdateLogPath()
  mkdirSync(dirname(logPath), { recursive: true })
  writeFileSync(logPath, '', 'utf8')
  writeSystemUpdateStatus('running', message, op)
  void setCacheOpRunning(true)
}

export function writeSystemUpdateStatus(
  status: 'running' | 'ok' | 'error',
  message = '',
  op: SystemOp = 'update'
): void {
  const dir = join(stackRoot(), 'data', 'panel')
  mkdirSync(dir, { recursive: true })
  const path = systemUpdateStatusPath()
  writeFileSync(
    path,
    JSON.stringify(
      {
        op,
        status,
        message,
        updatedAt: new Date().toISOString()
      },
      null,
      2
    ),
    'utf8'
  )
  if (status !== 'running') {
    void setCacheOpRunning(false)
  }
}

export function writeSiteOpStatus(
  domain: string,
  op: SiteOpKind,
  status: 'running' | 'ok' | 'error',
  message = ''
): void {
  const dir = join(stackRoot(), 'data', 'panel', 'site-ops')
  mkdirSync(dir, { recursive: true })
  const path = join(dir, `${domain}.json`)
  writeFileSync(
    path,
    JSON.stringify(
      {
        domain,
        op,
        status,
        message,
        updatedAt: new Date().toISOString()
      },
      null,
      2
    ),
    'utf8'
  )
  if (status !== 'running') {
    void setCacheOpRunning(false)
  }
}

export function siteOpStatusPath(domain: string): string {
  return join(stackRoot(), 'data', 'panel', 'site-ops', `${domain}.json`)
}

export function siteOpsLockPath(): string {
  return join(stackRoot(), 'data', 'panel', '.site-ops.lock')
}

/** True if a deploy / rollback / create / fix-permissions for this domain looks alive. */
export async function isSiteOpProcessAlive(domain: string, op?: SiteOpKind): Promise<boolean> {
  const safeDomain = domain.replace(/[^a-zA-Z0-9.-]/g, '')
  if (!safeDomain) return false
  if (inProcessOps.has(safeDomain)) return true
  const script =
    op === 'fix-permissions'
      ? `site-fix-permissions\\.sh ${safeDomain}`
      : op === 'create'
        ? `site-create\\.sh ${safeDomain}`
        : op === 'deploy' || op === 'rollback'
          ? `site-(deploy|rollback|git-sync)\\.sh ${safeDomain}`
          : `${SITE_OP_SCRIPTS} ${safeDomain}`
  return cachedProcessAlive(`site-op:${safeDomain}:${op || 'any'}`, () =>
    bashAliveCheck(`pgrep -af '${script}( |$)' >/dev/null 2>&1`)
  )
}

/** True if any site op script is running (any domain). */
export async function isAnySiteOpProcessAlive(): Promise<boolean> {
  if (inProcessOps.size > 0) return true
  return cachedProcessAlive('site-op:any', () =>
    bashAliveCheck(`pgrep -af '${SITE_OP_SCRIPTS} ' >/dev/null 2>&1`)
  )
}

export type ClearStuckJobsResult = {
  ok: true
  killedProcesses: boolean
  clearedUpdateLock: boolean
  clearedSiteOpsLock: boolean
  clearedSystemUpdateStatus: boolean
  clearedSiteOps: number
  clearedLogs: number
}

/**
 * Kill hung Update Dpanel / deploy / rollback / fix-permissions jobs, drop locks (the global build
 * lock frees itself once its owner PID is gone), mark running statuses as error, truncate logs.
 */
export function clearStuckJobs(): ClearStuckJobsResult {
  spawnSync(
    'bash',
    [
      '-lc',
      [
        "pkill -9 -f 'site-deploy\\.sh' 2>/dev/null || true",
        "pkill -9 -f 'site-rollback\\.sh' 2>/dev/null || true",
        "pkill -9 -f 'site-git-sync\\.sh' 2>/dev/null || true",
        "pkill -9 -f 'site-fix-permissions\\.sh' 2>/dev/null || true",
        "pkill -9 -f 'site-create\\.sh' 2>/dev/null || true",
        "pkill -9 -f 'infra/scripts/panel-update\\.sh' 2>/dev/null || true",
        "pkill -9 -f 'infra/scripts/panel-update-host\\.sh' 2>/dev/null || true",
        "pkill -9 -f 'infra/scripts/panel-rollback\\.sh' 2>/dev/null || true",
        "pkill -9 -f 'infra/scripts/update\\.sh' 2>/dev/null || true",
        `for id in $(docker ps -q 2>/dev/null); do
           cmd=$(docker inspect -f '{{json .Config.Cmd}}' "$id" 2>/dev/null || true)
           echo "$cmd" | grep -qE 'panel-(update|rollback)-host' && docker kill "$id" 2>/dev/null || true
         done`,
        'sleep 0.2'
      ].join('; ')
    ],
    { timeout: 20_000, encoding: 'utf8' }
  )

  inProcessOps.clear()
  let clearedUpdateLock = false
  let clearedSiteOpsLock = false
  try {
    rmSync(systemUpdateLockPath(), { recursive: true, force: true })
    clearedUpdateLock = true
  } catch {
    /* ignore */
  }
  try {
    rmSync(siteOpsLockPath(), { recursive: true, force: true })
    clearedSiteOpsLock = true
  } catch {
    /* ignore */
  }

  let clearedSystemUpdateStatus = false
  try {
    const path = systemUpdateStatusPath()
    if (existsSync(path)) {
      const raw = JSON.parse(readFileSync(path, 'utf8')) as { op?: SystemOp; status?: string }
      if (raw.status === 'running') {
        writeSystemUpdateStatus('error', `Cleared stuck ${raw.op || 'update'} (Clean Job)`, raw.op)
        clearedSystemUpdateStatus = true
      }
    }
  } catch {
    /* ignore */
  }

  let clearedSiteOps = 0
  const siteOpsDir = join(stackRoot(), 'data', 'panel', 'site-ops')
  try {
    if (existsSync(siteOpsDir)) {
      for (const name of readdirSync(siteOpsDir)) {
        if (!name.endsWith('.json')) continue
        const path = join(siteOpsDir, name)
        try {
          const data = JSON.parse(readFileSync(path, 'utf8')) as {
            domain?: string
            op?: string
            status?: string
          }
          if (data.status !== 'running') continue
          const domain = (data.domain || name.replace(/\.json$/, '')).trim().toLowerCase()
          const op: SiteOpKind = isSiteOpKind(data.op) ? data.op : 'deploy'
          writeSiteOpStatus(domain, op, 'error', 'Cleared stuck job (Clean Job)')
          clearedSiteOps += 1
        } catch {
          /* ignore one file */
        }
      }
    }
  } catch {
    /* ignore */
  }

  let clearedLogs = 0
  const truncateLog = (path: string) => {
    try {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, '', 'utf8')
      clearedLogs += 1
    } catch {
      /* ignore */
    }
  }
  truncateLog(systemUpdateLogPath())

  const nodeLogs = join(stackRoot(), 'logs', 'node')
  try {
    if (existsSync(nodeLogs)) {
      for (const name of readdirSync(nodeLogs)) {
        if (
          name.startsWith('site-deploy-') ||
          name.startsWith('site-rollback-') ||
          name.startsWith('site-fix-permissions-') ||
          name.startsWith('site-create-')
        ) {
          truncateLog(join(nodeLogs, name))
        }
      }
    }
  } catch {
    /* ignore */
  }

  void setCacheOpRunning(false)
  inProcessOps.clear()
  for (const lock of ['.site-build.lock']) {
    try {
      rmSync(join(stackRoot(), 'data', 'panel', lock), { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }

  return {
    ok: true,
    killedProcesses: true,
    clearedUpdateLock,
    clearedSiteOpsLock,
    clearedSystemUpdateStatus,
    clearedSiteOps,
    clearedLogs
  }
}

/** Start a bash script in the background (panel API returns immediately — no 502 from long work). */
export function runScriptDetached(
  script: string,
  args: string[] = [],
  extraEnv: Record<string, string> = {},
  logDomain?: string,
  logOp?: string
): void {
  let stdio: 'ignore' | ['ignore', number, number] = 'ignore'
  if (logDomain && logOp) {
    const logPath = join(stackRoot(), 'logs/node', siteLogBasename(logDomain, logOp))
    mkdirSync(dirname(logPath), { recursive: true })
    const fd = openSync(logPath, 'a')
    stdio = ['ignore', fd, fd]
  }
  const child = spawn('bash', [scriptPath(script), ...args], {
    cwd: stackRoot(),
    env: { ...process.env, STACK_ROOT: stackRoot(), ...extraEnv },
    detached: true,
    stdio
  })
  child.unref()
}

export async function runScript(
  script: string,
  args: string[] = [],
  timeoutMs = 120_000,
  extraEnv: Record<string, string> = {}
): Promise<string> {
  try {
    const { stdout, stderr } = await execFileAsync('bash', [scriptPath(script), ...args], {
      env: { ...process.env, STACK_ROOT: stackRoot(), ...extraEnv },
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024
    })
    const out = (stdout || '').trim()
    const err = (stderr || '').trim()
    if (out) return out
    if (err) return err
    return ''
  } catch (e: unknown) {
    throw new Error(scriptErrorMessage(e))
  }
}

/** Parse last JSON object line from bash script stdout (ignores log lines). */
export function parseScriptJson<T extends Record<string, unknown>>(stdout: string): T {
  const lines = stdout
    .trim()
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('{'))
  const last = lines[lines.length - 1]
  if (!last) {
    throw new Error('Script did not return JSON')
  }
  return JSON.parse(last) as T
}

export function authFilePath(): string {
  return join(stackRoot(), 'data', 'panel', 'auth.json')
}

export async function readAuth() {
  const raw = await readFile(authFilePath(), 'utf8')
  return JSON.parse(raw) as { email: string; passwordHash: string }
}

export async function updateAuthPassword(passwordHash: string): Promise<void> {
  const auth = await readAuth()
  const path = authFilePath()
  await writeRegistryAtomic(path, { ...auth, passwordHash })
  try {
    chmodSync(path, 0o600)
  } catch {
    /* ignore when path is not writable (local dev) */
  }
}

/**
 * Start a runtime op (deploy / rollback) without killing anything: the caller already checked
 * that no op is running for this site (deploy.md §1 — one op per site, extra requests queue).
 */
export function beginRuntimeOp(domain: string, op: 'deploy' | 'rollback', message: string): string {
  const logPath = siteOpLogPath(domain, op)
  mkdirSync(dirname(logPath), { recursive: true })
  writeFileSync(logPath, '', 'utf8')
  writeSiteOpStatus(domain, op, 'running', message)
  void setCacheOpRunning(true)
  return logPath
}

/** Append one line to a site op log ("[dpanel] <time> msg"). Never pass secrets here. */
export function appendSiteOpLog(domain: string, op: Exclude<SiteLogKind, 'container'>, line: string): void {
  const logPath = siteOpLogPath(domain, op)
  mkdirSync(dirname(logPath), { recursive: true })
  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19)
  appendFileSync(logPath, `[dpanel] ${stamp} ${line}\n`, 'utf8')
}

/**
 * Run a script detached (survives panel restart) with output appended to a log file,
 * and resolve with its exit code while this process lives.
 */
export function runScriptToLog(
  script: string,
  args: string[],
  logPath: string,
  extraEnv: Record<string, string> = {}
): Promise<number> {
  mkdirSync(dirname(logPath), { recursive: true })
  const fd = openSync(logPath, 'a')
  return new Promise((resolve) => {
    const child = spawn('bash', [scriptPath(script), ...args], {
      cwd: stackRoot(),
      env: { ...process.env, STACK_ROOT: stackRoot(), ...extraEnv },
      detached: true,
      stdio: ['ignore', fd, fd]
    })
    child.on('error', () => resolve(127))
    child.on('exit', (code) => resolve(code ?? 1))
    child.unref()
  })
}
