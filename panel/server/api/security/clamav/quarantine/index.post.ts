import { requireAuth } from '../../../../utils/auth-guard'
import {
  MAX_QUARANTINE_BULK,
  quarantineError,
  quarantineHit
} from '../../../../utils/clamav-quarantine'

/** Move infected files of a scan into quarantine. Body: { scanId, paths: string[] } */
export default defineEventHandler(async (event) => {
  const email = requireAuth(event)
  const body = await readBody<{ scanId?: string; paths?: unknown }>(event).catch(() => null)
  const scanId = String(body?.scanId || '').trim()
  const paths = Array.isArray(body?.paths) ? [...new Set(body.paths.map(String))] : []
  if (!scanId || !paths.length) {
    throw createError({ statusCode: 400, statusMessage: 'scanId and paths are required' })
  }
  if (paths.length > MAX_QUARANTINE_BULK) {
    throw createError({ statusCode: 400, statusMessage: `Too many files (max ${MAX_QUARANTINE_BULK})` })
  }

  let moved = 0
  const failed: { path: string; error: string }[] = []
  for (const path of paths) {
    try {
      await quarantineHit(scanId, path, email)
      moved += 1
    } catch (e: unknown) {
      failed.push({ path, error: quarantineError(e) })
    }
  }
  return { ok: failed.length === 0, moved, failed }
})
