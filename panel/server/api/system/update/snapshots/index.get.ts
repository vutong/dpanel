import { requireAuth } from '../../../../utils/auth-guard'
import { listSnapshotIds, listSnapshots } from '../../../../utils/snapshots'

/** ?count=1 → only the number (dashboard button), without measuring folder sizes. */
export default defineEventHandler(async (event) => {
  requireAuth(event)
  if (getQuery(event).count) {
    return { count: (await listSnapshotIds()).length, snapshots: [] }
  }
  const snapshots = await listSnapshots()
  return { count: snapshots.length, snapshots }
})
