import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { closeSync, createWriteStream, existsSync, openSync, readFileSync } from 'node:fs'
import { mkdir, open, readdir, readFile, rm, stat, statfs, truncate } from 'node:fs/promises'
import { join } from 'node:path'
import type { IncomingMessage } from 'node:http'
import { readRegistryJson, writeRegistryAtomic } from './cache-store'
import { scriptPath, stackRoot } from './stack'

/**
 * SQL dumps uploaded for import (Databases → Import database).
 *
 * data/db-imports/<id>.data      — raw file (.sql or gzip)
 * data/db-imports/<id>.json      — meta (name, size, received, status)
 * data/db-imports/<id>.import.json — last import status (written by panel + db-import.sh)
 * data/db-imports/<id>.progress  — bytes read by the import stream
 * data/db-imports/<id>.log       — output of the last import
 *
 * Upload is chunked (CHUNK_BYTES < nginx client_max_body_size 64m and Cloudflare's 100 MB body
 * limit) so dumps of several GB go through; the import streams the file into the mariadb client.
 */

export const CHUNK_BYTES = 16 * 1024 * 1024
/** Hard cap for one chunk request (client sends CHUNK_BYTES). */
const CHUNK_MAX_BYTES = 32 * 1024 * 1024
const MAX_FILE_BYTES = 200 * 1024 ** 3
/** Disk space left after the upload (MariaDB needs room to grow during the import). */
const DISK_RESERVE_BYTES = 1024 ** 3
const ID_RE = /^[a-f0-9-]{36}$/
const NAME_EXT_RE = /\.(sql|sql\.gz|gz)$/i

export type DbImportFileStatus = 'uploading' | 'ready'

export type DbImportMeta = {
  id: string
  name: string
  size: number
  status: DbImportFileStatus
  createdAt: string
  completedAt?: string | null
  /** Panel account that uploaded it ('owner' or users.json id). Users only see their own files. */
  ownerUid?: string
}

export type DbImportRun = {
  status: 'running' | 'ok' | 'error' | 'cancelled'
  database: string
  pid?: number | null
  startedAt: string
  finishedAt?: string | null
  error?: string | null
}

export type DbImportEntry = DbImportMeta & {
  received: number
  import: (DbImportRun & { bytesRead?: number | null }) | null
}

export function dbImportsDir(): string {
  return join(stackRoot(), 'data', 'db-imports')
}

function filePaths(id: string) {
  const dir = dbImportsDir()
  return {
    data: join(dir, `${id}.data`),
    meta: join(dir, `${id}.json`),
    run: join(dir, `${id}.import.json`),
    progress: join(dir, `${id}.progress`),
    log: join(dir, `${id}.log`)
  }
}

export function assertImportId(id: string): string {
  const v = (id || '').trim().toLowerCase()
  if (!ID_RE.test(v)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid upload id' })
  }
  return v
}

function sanitizeFileName(name: string): string {
  const base = (name || '').split(/[\\/]/).pop() || ''
  // eslint-disable-next-line no-control-regex
  const clean = base.replace(/[\u0000-\u001f\u007f"<>|]/g, '').trim().slice(0, 200)
  return clean
}

async function fileSize(path: string): Promise<number> {
  try {
    return (await stat(path)).size
  } catch {
    return 0
  }
}

export async function readImportMeta(id: string): Promise<DbImportMeta> {
  const meta = await readRegistryJson<DbImportMeta>(filePaths(id).meta)
  if (!meta || meta.id !== id) {
    throw createError({ statusCode: 404, statusMessage: 'Uploaded file not found' })
  }
  return meta
}

function pidAlive(pid: number | null | undefined): boolean {
  if (!pid || pid <= 0) return false
  try {
    process.kill(pid, 0)
  } catch {
    return false
  }
  try {
    const cmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8')
    return cmd.includes('db-import.sh')
  } catch {
    // No /proc (local dev on macOS/Windows): trust kill(0).
    return true
  }
}

async function readRun(id: string): Promise<DbImportRun | null> {
  const paths = filePaths(id)
  const run = await readRegistryJson<DbImportRun>(paths.run)
  if (!run) return null
  if (run.status === 'running' && !pidAlive(run.pid)) {
    // Re-read: the script may have just written its final status.
    const again = await readRegistryJson<DbImportRun>(paths.run)
    if (again && again.status !== 'running') return again
    const fixed: DbImportRun = {
      ...run,
      status: 'error',
      finishedAt: new Date().toISOString(),
      error: 'Import process stopped unexpectedly (panel restarted?)'
    }
    await writeRegistryAtomic(paths.run, fixed)
    return fixed
  }
  return run
}

export async function isImportRunning(id: string): Promise<boolean> {
  const run = await readRun(id)
  return run?.status === 'running'
}

export async function listImports(): Promise<DbImportEntry[]> {
  const dir = dbImportsDir()
  let names: string[] = []
  try {
    names = await readdir(dir)
  } catch {
    return []
  }
  const ids = names
    .filter((n) => n.endsWith('.json') && !n.endsWith('.import.json'))
    .map((n) => n.slice(0, -'.json'.length))
    .filter((id) => ID_RE.test(id))

  const rows: DbImportEntry[] = []
  for (const id of ids) {
    const paths = filePaths(id)
    const meta = await readRegistryJson<DbImportMeta>(paths.meta)
    if (!meta || meta.id !== id) continue
    const received = await fileSize(paths.data)
    const run = await readRun(id)
    let bytesRead: number | null = null
    if (run) {
      try {
        const n = Number((await readFile(paths.progress, 'utf8')).trim())
        bytesRead = Number.isFinite(n) ? n : null
      } catch {
        bytesRead = null
      }
    }
    rows.push({ ...meta, received, import: run ? { ...run, bytesRead } : null })
  }
  rows.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
  return rows
}

/** Start (or resume) an upload. Resumes an unfinished upload of the same name + size by the same account. */
export async function initUpload(rawName: string, size: number, ownerUid: string) {
  const name = sanitizeFileName(rawName)
  if (!name || !NAME_EXT_RE.test(name)) {
    throw createError({ statusCode: 400, statusMessage: 'Only .sql or .sql.gz files are allowed' })
  }
  if (!Number.isSafeInteger(size) || size <= 0) {
    throw createError({ statusCode: 400, statusMessage: 'File is empty' })
  }
  if (size > MAX_FILE_BYTES) {
    throw createError({ statusCode: 413, statusMessage: 'File too large' })
  }

  const dir = dbImportsDir()
  await mkdir(dir, { recursive: true })

  const existing = (await listImports()).find(
    (r) => r.status === 'uploading' && r.name === name && r.size === size && (r.ownerUid || 'owner') === ownerUid
  )
  if (existing) {
    return { id: existing.id, received: existing.received, chunkSize: CHUNK_BYTES }
  }

  try {
    const fs = await statfs(dir)
    const free = Number(fs.bavail) * Number(fs.bsize)
    if (Number.isFinite(free) && free < size + DISK_RESERVE_BYTES) {
      const gb = (n: number) => `${(n / 1024 ** 3).toFixed(1)} GB`
      throw createError({
        statusCode: 507,
        statusMessage: `Not enough disk space: ${gb(free)} free, need ${gb(size + DISK_RESERVE_BYTES)}`
      })
    }
  } catch (e: unknown) {
    if (e && typeof e === 'object' && 'statusCode' in e) throw e
    /* statfs unsupported — skip check */
  }

  const id = randomUUID()
  const paths = filePaths(id)
  closeSync(openSync(paths.data, 'w'))
  const meta: DbImportMeta = {
    id,
    name,
    size,
    status: 'uploading',
    createdAt: new Date().toISOString(),
    completedAt: null,
    ownerUid
  }
  await writeRegistryAtomic(paths.meta, meta)
  return { id, received: 0, chunkSize: CHUNK_BYTES }
}

const chunkLocks = new Set<string>()

/** Append one chunk (raw request body) at `offset`. */
export async function writeChunk(id: string, offset: number, req: IncomingMessage) {
  const meta = await readImportMeta(id)
  if (meta.status !== 'uploading') {
    throw createError({ statusCode: 409, statusMessage: 'Upload already completed' })
  }
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid offset' })
  }
  const len = Number(req.headers['content-length'] || 0)
  if (!Number.isFinite(len) || len <= 0 || len > CHUNK_MAX_BYTES) {
    throw createError({ statusCode: 413, statusMessage: 'Invalid chunk size' })
  }
  if (offset + len > meta.size) {
    throw createError({ statusCode: 400, statusMessage: 'Chunk exceeds declared file size' })
  }
  if (chunkLocks.has(id)) {
    throw createError({ statusCode: 409, statusMessage: 'Another chunk is being written' })
  }

  chunkLocks.add(id)
  const paths = filePaths(id)
  try {
    const current = await fileSize(paths.data)
    if (offset > current) {
      throw createError({
        statusCode: 409,
        statusMessage: `Offset mismatch (server has ${current} bytes)`,
        data: { received: current }
      })
    }
    // Retry of a chunk that was partly written: drop the tail, then append again.
    if (offset < current) await truncate(paths.data, offset)

    let written = 0
    await new Promise<void>((resolve, reject) => {
      const out = createWriteStream(paths.data, { flags: 'a' })
      let failed = false
      const fail = (err: Error) => {
        if (failed) return
        failed = true
        req.unpipe(out)
        out.destroy()
        reject(err)
      }
      req.on('data', (buf: Buffer) => {
        written += buf.length
        if (written > len) fail(new Error('Chunk larger than Content-Length'))
      })
      req.on('aborted', () => fail(new Error('Upload aborted')))
      req.on('error', fail)
      out.on('error', fail)
      out.on('finish', () => {
        if (!failed) resolve()
      })
      req.pipe(out)
    })

    if (written !== len) {
      await truncate(paths.data, offset)
      throw createError({ statusCode: 400, statusMessage: 'Incomplete chunk' })
    }
    return { received: offset + written }
  } catch (e: unknown) {
    if (e && typeof e === 'object' && 'statusCode' in e) throw e
    try {
      await truncate(paths.data, offset)
    } catch {
      /* ignore */
    }
    throw createError({
      statusCode: 400,
      statusMessage: e instanceof Error ? e.message : 'Chunk write failed'
    })
  } finally {
    chunkLocks.delete(id)
  }
}

export async function completeUpload(id: string): Promise<DbImportMeta> {
  const meta = await readImportMeta(id)
  if (meta.status === 'ready') return meta
  const received = await fileSize(filePaths(id).data)
  if (received !== meta.size) {
    throw createError({
      statusCode: 409,
      statusMessage: `Upload incomplete: ${received} / ${meta.size} bytes`
    })
  }
  const next: DbImportMeta = { ...meta, status: 'ready', completedAt: new Date().toISOString() }
  await writeRegistryAtomic(filePaths(id).meta, next)
  return next
}

export async function deleteImport(id: string): Promise<void> {
  await readImportMeta(id)
  if (chunkLocks.has(id)) {
    throw createError({ statusCode: 409, statusMessage: 'Upload in progress' })
  }
  if (await isImportRunning(id)) {
    throw createError({ statusCode: 409, statusMessage: 'Import is running — cancel it first' })
  }
  const paths = filePaths(id)
  for (const p of [paths.data, paths.run, paths.progress, paths.log, paths.meta]) {
    await rm(p, { force: true })
  }
}

const DB_NAME_RE = /^[a-zA-Z0-9_]+$/
const SYSTEM_DBS = new Set(['mysql', 'information_schema', 'performance_schema', 'sys'])

/**
 * Run db-import.sh in the background (detached process group). `scoped`: started by a panel user —
 * the dump runs as a temporary MariaDB account limited to `database`, client sandboxed.
 */
export async function startImport(id: string, database: string, scoped = false): Promise<DbImportRun> {
  const meta = await readImportMeta(id)
  if (meta.status !== 'ready') {
    throw createError({ statusCode: 409, statusMessage: 'Upload is not complete' })
  }
  const db = (database || '').trim()
  if (!DB_NAME_RE.test(db) || SYSTEM_DBS.has(db.toLowerCase())) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid database name' })
  }
  const all = await listImports()
  if (all.some((r) => r.import?.status === 'running')) {
    throw createError({
      statusCode: 409,
      statusMessage: 'Another import is running — wait for it to finish'
    })
  }

  const paths = filePaths(id)
  await rm(paths.progress, { force: true })
  const fd = openSync(paths.log, 'w')
  const child = spawn('bash', [scriptPath('db-import.sh'), id, db], {
    cwd: stackRoot(),
    env: { ...process.env, STACK_ROOT: stackRoot(), DPANEL_IMPORT_SCOPED: scoped ? '1' : '' },
    detached: true,
    stdio: ['ignore', fd, fd]
  })
  closeSync(fd)
  const run: DbImportRun = {
    status: 'running',
    database: db,
    pid: child.pid ?? null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    error: null
  }
  await writeRegistryAtomic(paths.run, run)
  child.on('error', async (err) => {
    await writeRegistryAtomic(paths.run, {
      ...run,
      status: 'error',
      finishedAt: new Date().toISOString(),
      error: err.message
    })
  })
  child.unref()
  return run
}

export async function cancelImport(id: string): Promise<void> {
  await readImportMeta(id)
  const paths = filePaths(id)
  const run = await readRun(id)
  if (!run || run.status !== 'running') {
    throw createError({ statusCode: 409, statusMessage: 'No import is running' })
  }
  if (run.pid) {
    try {
      // Detached → own process group: stops bash, the reader and docker exec.
      process.kill(-run.pid, 'SIGTERM')
    } catch {
      try {
        process.kill(run.pid, 'SIGTERM')
      } catch {
        /* already gone */
      }
    }
  }
  await writeRegistryAtomic(paths.run, {
    ...run,
    status: 'cancelled',
    finishedAt: new Date().toISOString(),
    error: 'Cancelled by user (statements already executed are kept)'
  })
}

/** Last ~16 KB of the import log. */
export async function readImportLog(id: string): Promise<string> {
  await readImportMeta(id)
  const path = filePaths(id).log
  if (!existsSync(path)) return ''
  const size = await fileSize(path)
  const max = 16 * 1024
  const fh = await open(path, 'r')
  try {
    const start = Math.max(0, size - max)
    const buf = Buffer.alloc(size - start)
    await fh.read(buf, 0, buf.length, start)
    return buf.toString('utf8')
  } finally {
    await fh.close()
  }
}
