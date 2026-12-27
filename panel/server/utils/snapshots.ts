import { execFile } from 'node:child_process'
import { access, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { stackRoot } from './stack'

const execFileAsync = promisify(execFile)
const SNAPSHOT_ID = /^\d{8}-\d{6}$/

export type UpdateSnapshot = {
  id: string
  version: string
  createdAt: string
  /** Files only; the Docker images of the snapshot are not counted. */
  sizeBytes: number | null
}

/** Snapshots written by update.sh before each update. */
function snapshotDir(id = ''): string {
  return join(stackRoot(), 'data', 'update-backups', id)
}

export function isSnapshotId(v: unknown): v is string {
  return typeof v === 'string' && SNAPSHOT_ID.test(v)
}

export async function snapshotExists(id: string): Promise<boolean> {
  return access(join(snapshotDir(id), '.complete')).then(
    () => true,
    () => false
  )
}

/** Complete snapshots, newest first. */
export async function listSnapshotIds(): Promise<string[]> {
  const names = await readdir(snapshotDir()).catch(() => [] as string[])
  const ids = names.filter(isSnapshotId).sort().reverse()
  const complete = await Promise.all(ids.map(snapshotExists))
  return ids.filter((_, i) => complete[i])
}

async function readSnapshot(id: string): Promise<UpdateSnapshot> {
  const [meta, sizeBytes] = await Promise.all([
    readFile(join(snapshotDir(id), 'meta.env'), 'utf8').catch(() => ''),
    execFileAsync('du', ['-sk', snapshotDir(id)], { timeout: 30_000 }).then(
      ({ stdout }) => (Number.parseInt(stdout, 10) || 0) * 1024,
      () => null
    )
  ])
  const version = meta.match(/^SNAP_VERSION=(.*)$/m)?.[1]?.replace(/\\/g, '') || 'unknown'
  // The id is the UTC time of the snapshot: YYYYMMDD-HHMMSS.
  const createdAt = id.replace(/^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)$/, '$1-$2-$3T$4:$5:$6Z')
  return { id, version, createdAt, sizeBytes }
}

export async function listSnapshots(): Promise<UpdateSnapshot[]> {
  return Promise.all((await listSnapshotIds()).map(readSnapshot))
}
