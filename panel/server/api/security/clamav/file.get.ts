import { requireAuth } from '../../../utils/auth-guard'
import { quarantineError, viewHit, viewQuarantined } from '../../../utils/clamav-quarantine'

/** Content of an infected file as text in JSON: ?scanId=&path= (scan hit) or ?id= (quarantined). */
export default defineEventHandler(async (event) => {
  requireAuth(event)
  const q = getQuery(event)
  const id = String(q.id || '')
  try {
    const file = id
      ? await viewQuarantined(id)
      : await viewHit(String(q.scanId || ''), String(q.path || ''))
    return { ok: true, file }
  } catch (e: unknown) {
    throw createError({ statusCode: 409, statusMessage: quarantineError(e) })
  }
})
