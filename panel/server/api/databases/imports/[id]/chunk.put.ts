import { requireAuth } from '../../../../utils/auth-guard'
import { assertImportId, writeChunk } from '../../../../utils/db-imports'

/** Raw body = bytes of the file starting at ?offset=. */
export default defineEventHandler(async (event) => {
  requireAuth(event)
  const id = assertImportId(getRouterParam(event, 'id') || '')
  const offset = Number(getQuery(event).offset)
  return writeChunk(id, offset, event.node.req)
})
