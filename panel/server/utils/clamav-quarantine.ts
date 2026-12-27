import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import {
  chmod,
  chown,
  copyFile,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile
} from 'node:fs/promises'
import { join } from 'node:path'
import { readScanDetail, type ClamavInfectedHit } from './clamav-scans'
import { stackRoot } from './stack'

/**
 * Quarantine of infected files: data/panel/clamav-quarantine/<id>.bin (the file, root only) and
 * <id>.json (where it came from). The folder is not served by nginx and not covered by scans.
 * Files are always picked from a scan result, never from a path the client made up.
 */
export type QuarantineItem = {
  id: string
  path: string
  domain: string | null
  relPath: string
  threat: string
  size: number
  mode: number
  uid: number
  gid: number
  quarantinedAt: string
  by: string
}

export type HitState = 'present' | 'quarantined' | 'missing'

export const MAX_QUARANTINE_BULK = 200
export const MAX_VIEW_BYTES = 256 * 1024

const ID_RE = /^[a-z0-9]+-[a-f0-9]{12}$/
/** Paths in scan results are host paths, whatever STACK_ROOT is here. */
const SCAN_ROOTS = [
  { prefix: '/opt/stack/apps/', dir: ['apps'] },
  { prefix: '/opt/stack/data/sites/', dir: ['data', 'sites'] }
]

function quarantineDir(): string {
  return join(stackRoot(), 'data', 'panel', 'clamav-quarantine')
}

function binPath(id: string): string {
  return join(quarantineDir(), `${id}.bin`)
}

function metaPath(id: string): string {
  return join(quarantineDir(), `${id}.json`)
}

function errCode(e: unknown): string {
  return String((e as NodeJS.ErrnoException)?.code || '')
}

/** "/opt/stack/apps/a.com/x.php: Php.Webshell-1 FOUND" → "Php.Webshell-1" */
export function threatOf(line: string): string {
  const m = String(line || '').match(/:\s*([^:]+?)\s+FOUND\s*$/)
  return m?.[1] || 'Unknown'
}

/**
 * Host path of a hit → path in this container. The parent folder must be exactly where the scan
 * saw it: a folder replaced by a symlink since then is refused.
 */
async function locate(path: string): Promise<string> {
  const root = SCAN_ROOTS.find((r) => path.startsWith(r.prefix))
  if (!root) throw new Error('Path is outside the website folders')
  const parts = path.slice(root.prefix.length).split('/')
  if (path.includes('\0') || parts.some((p) => !p || p === '.' || p === '..')) {
    throw new Error('Invalid path')
  }
  const panel = String(process.env.PANEL_DOMAIN || '').trim().toLowerCase()
  if (panel && parts[0] === panel && (parts[1] === '.output' || parts[1] === 'node_modules')) {
    throw new Error('This file belongs to the panel itself — run: sudo dpanel update')
  }
  let realParent: string
  let expected: string
  try {
    const realRoot = await realpath(join(stackRoot(), ...root.dir))
    expected = join(realRoot, ...parts.slice(0, -1))
    realParent = await realpath(expected)
  } catch {
    throw new Error('The folder of this file no longer exists')
  }
  if (realParent !== expected) throw new Error('The folder of this file was replaced by a link')
  return join(realParent, parts[parts.length - 1]!)
}

async function assertRegularFile(abs: string) {
  let st
  try {
    st = await lstat(abs)
  } catch {
    throw new Error('File no longer exists')
  }
  if (!st.isFile()) throw new Error('Not a regular file')
  return st
}

async function moveFile(from: string, to: string): Promise<void> {
  try {
    await rename(from, to)
  } catch (e) {
    if (errCode(e) !== 'EXDEV') throw e
    await copyFile(from, to, constants.COPYFILE_EXCL)
    await rm(from)
  }
}

function hitOf(scanId: string, path: string): ClamavInfectedHit {
  const hit = readScanDetail(scanId)?.infected?.find((h) => h.path === path)
  if (!hit) throw new Error('This file is not in the scan result')
  return hit
}

async function readItem(id: string): Promise<QuarantineItem> {
  if (!ID_RE.test(id)) throw new Error('Invalid quarantine id')
  try {
    return JSON.parse(await readFile(metaPath(id), 'utf8')) as QuarantineItem
  } catch {
    throw new Error('Not in quarantine any more')
  }
}

export async function listQuarantine(): Promise<QuarantineItem[]> {
  let names: string[]
  try {
    names = await readdir(quarantineDir())
  } catch {
    return []
  }
  const items: QuarantineItem[] = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    try {
      items.push(await readItem(name.slice(0, -5)))
    } catch {
      /* damaged entry */
    }
  }
  return items.sort((a, b) => b.quarantinedAt.localeCompare(a.quarantinedAt))
}

/** What happened to each infected file of a scan since then. */
export async function hitStates(scanId: string): Promise<Record<string, HitState>> {
  const scan = readScanDetail(scanId)
  const out: Record<string, HitState> = {}
  if (!scan?.infected?.length) return out
  const quarantined = new Set(
    (await listQuarantine()).filter((q) => q.quarantinedAt >= scan.startedAt).map((q) => q.path)
  )
  for (const { path } of scan.infected) {
    try {
      await assertRegularFile(await locate(path))
      out[path] = 'present'
    } catch (e) {
      // Panel files exist but are refused: keep them visible as present.
      const refused = e instanceof Error && e.message.includes('panel itself')
      out[path] = refused ? 'present' : quarantined.has(path) ? 'quarantined' : 'missing'
    }
  }
  return out
}

export async function quarantineHit(scanId: string, path: string, by: string): Promise<QuarantineItem> {
  const hit = hitOf(scanId, path)
  const abs = await locate(hit.path)
  const st = await assertRegularFile(abs)
  const item: QuarantineItem = {
    id: `${Date.now().toString(36)}-${randomBytes(6).toString('hex')}`,
    path: hit.path,
    domain: hit.domain,
    relPath: hit.relPath,
    threat: threatOf(hit.line),
    size: st.size,
    mode: st.mode & 0o777,
    uid: st.uid,
    gid: st.gid,
    quarantinedAt: new Date().toISOString(),
    by
  }
  await mkdir(quarantineDir(), { recursive: true, mode: 0o700 })
  // Metadata first: a moved file must never be left without its origin.
  await writeFile(metaPath(item.id), `${JSON.stringify(item, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
  try {
    await moveFile(abs, binPath(item.id))
  } catch (e) {
    await rm(metaPath(item.id), { force: true })
    throw e
  }
  await chown(binPath(item.id), 0, 0).catch(() => {})
  await chmod(binPath(item.id), 0o600).catch(() => {})
  return item
}

export async function restoreQuarantined(id: string): Promise<QuarantineItem> {
  const item = await readItem(id)
  const abs = await locate(item.path)
  const exists = await lstat(abs).then(
    () => true,
    () => false
  )
  if (exists) throw new Error('A file with this name exists again — move or delete it first')
  await assertRegularFile(binPath(id))
  await moveFile(binPath(id), abs)
  await chown(abs, item.uid, item.gid).catch(() => {})
  await chmod(abs, item.mode & 0o777).catch(() => {})
  await rm(metaPath(id), { force: true })
  return item
}

export async function deleteQuarantined(id: string): Promise<QuarantineItem> {
  const item = await readItem(id)
  await rm(binPath(id), { force: true })
  await rm(metaPath(id), { force: true })
  return item
}

export type FileView = {
  path: string
  size: number
  binary: boolean
  truncated: boolean
  content: string
}

async function viewFile(abs: string, path: string): Promise<FileView> {
  await assertRegularFile(abs)
  const fh = await open(abs, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const { size } = await fh.stat()
    const buf = Buffer.alloc(Math.min(size, MAX_VIEW_BYTES))
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    const data = buf.subarray(0, bytesRead)
    const binary = data.includes(0)
    return {
      path,
      size,
      binary,
      truncated: size > bytesRead,
      content: binary ? '' : data.toString('utf8')
    }
  } finally {
    await fh.close()
  }
}

export async function viewHit(scanId: string, path: string): Promise<FileView> {
  const hit = hitOf(scanId, path)
  return viewFile(await locate(hit.path), hit.path)
}

export async function viewQuarantined(id: string): Promise<FileView> {
  const item = await readItem(id)
  return viewFile(binPath(id), item.path)
}

/** Message for the UI, without server paths from Node errors. */
export function quarantineError(e: unknown): string {
  const code = errCode(e)
  if (code === 'EACCES' || code === 'EPERM') return 'Permission denied'
  if (code === 'ENOSPC') return 'Disk is full'
  if (code) return `File operation failed (${code})`
  return e instanceof Error ? e.message : 'File operation failed'
}
