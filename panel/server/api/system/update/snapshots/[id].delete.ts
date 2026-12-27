import { requireAuth } from '../../../../utils/auth-guard'
import { isSnapshotId, snapshotExists } from '../../../../utils/snapshots'
import { runningSystemOp, runScript, scriptErrorMessage } from '../../../../utils/stack'

export default defineEventHandler(async (event) => {
  requireAuth(event)
  const id = getRouterParam(event, 'id')
  if (!isSnapshotId(id) || !(await snapshotExists(id))) {
    throw createError({ statusCode: 404, statusMessage: 'Snapshot not found' })
  }
  const running = await runningSystemOp()
  if (running) {
    throw createError({ statusCode: 409, statusMessage: `Dpanel ${running} is running — it may need this snapshot` })
  }
  try {
    await runScript('snapshot-delete.sh', [id])
  } catch (err) {
    throw createError({ statusCode: 500, statusMessage: scriptErrorMessage(err) })
  }
  return { ok: true }
})
