import { requireAuth } from '../../../../../utils/auth-guard'
import { quarantineError, restoreQuarantined } from '../../../../../utils/clamav-quarantine'

/** Put a quarantined file back where it was (false positive). Never overwrites a file. */
export default defineEventHandler(async (event) => {
  requireAuth(event)
  try {
    const item = await restoreQuarantined(String(getRouterParam(event, 'id') || ''))
    return { ok: true, path: item.path }
  } catch (e: unknown) {
    throw createError({ statusCode: 409, statusMessage: quarantineError(e) })
  }
})
