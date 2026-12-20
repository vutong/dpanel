import { requireImportAccess } from '../../../../utils/db-access'
import { assertImportId, writeChunk } from '../../../../utils/db-imports'

/** Raw body = bytes of the file starting at ?offset=. */
export default defineEventHandler(async (event) => {
  const id = assertImportId(getRouterParam(event, 'id') || '')
  await requireImportAccess(event, id)
  const offset = Number(getQuery(event).offset)
  return writeChunk(id, offset, event.node.req)
})
