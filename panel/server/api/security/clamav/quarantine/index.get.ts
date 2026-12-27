import { requireAuth } from '../../../../utils/auth-guard'
import { hitStates, listQuarantine } from '../../../../utils/clamav-quarantine'

/** Quarantined files; with ?scanId= also the current state of every hit of that scan. */
export default defineEventHandler(async (event) => {
  requireAuth(event)
  const scanId = String(getQuery(event).scanId || '').trim()
  return {
    ok: true,
    items: await listQuarantine(),
    files: scanId ? await hitStates(scanId) : {}
  }
})
