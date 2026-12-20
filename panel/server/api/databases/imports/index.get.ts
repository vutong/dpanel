import { requireAuth } from '../../../utils/auth-guard'
import { CHUNK_BYTES, listImports } from '../../../utils/db-imports'

/** Uploaded SQL files + status of their last import. */
export default defineEventHandler(async (event) => {
  requireAuth(event)
  return { files: await listImports(), chunkSize: CHUNK_BYTES }
})
