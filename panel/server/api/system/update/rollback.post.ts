import { requireAuth } from '../../../utils/auth-guard'
import { isSnapshotId, snapshotExists } from '../../../utils/snapshots'
import { beginSystemUpdate, runningSystemOp, runScriptDetached } from '../../../utils/stack'

/** Progress: same status + log endpoints as the update (system/update/operation, log). */
export default defineEventHandler(async (event) => {
  requireAuth(event)
  const id = (await readBody<{ id?: string }>(event))?.id
  if (!isSnapshotId(id) || !(await snapshotExists(id))) {
    throw createError({ statusCode: 404, statusMessage: 'Snapshot not found' })
  }
  const running = await runningSystemOp()
  if (running) {
    throw createError({ statusCode: 409, statusMessage: `Dpanel ${running} is running — wait for it to finish` })
  }
  beginSystemUpdate(`Starting rollback to snapshot ${id}…`, 'rollback')
  runScriptDetached('panel-rollback.sh', [id])
  return { ok: true, accepted: true, op: 'rollback' as const }
})
