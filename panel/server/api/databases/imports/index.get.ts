import { canSeeImport, requireAnyDatabasePerm } from '../../../utils/db-access'
import { CHUNK_BYTES, listImports } from '../../../utils/db-imports'

/** Uploaded SQL files + status of their last import (users: their own uploads only). */
export default defineEventHandler(async (event) => {
  const principal = requireAnyDatabasePerm(event)
  const files = (await listImports()).filter((f) => canSeeImport(principal, f))
  return { files, chunkSize: CHUNK_BYTES }
})
