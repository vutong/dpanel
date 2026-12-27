import { requireAuth } from '../../../../utils/auth-guard'
import { deleteQuarantined, quarantineError } from '../../../../utils/clamav-quarantine'

/** Delete a quarantined file for good. */
export default defineEventHandler(async (event) => {
  requireAuth(event)
  try {
    const item = await deleteQuarantined(String(getRouterParam(event, 'id') || ''))
    return { ok: true, path: item.path }
  } catch (e: unknown) {
    throw createError({ statusCode: 409, statusMessage: quarantineError(e) })
  }
})
