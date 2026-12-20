import { requireAnyDatabasePerm } from '../../../utils/db-access'
import { initUpload } from '../../../utils/db-imports'

/** Start (or resume) a chunked upload: { name, size } → { id, received, chunkSize }. */
export default defineEventHandler(async (event) => {
  const principal = requireAnyDatabasePerm(event)
  const body = await readBody<{ name?: string; size?: number }>(event).catch(() => null)
  return initUpload(String(body?.name || ''), Number(body?.size), principal.uid)
})
