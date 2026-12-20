import { requireImportAccess } from '../../../../utils/db-access'
import { assertImportId, readImportLog } from '../../../../utils/db-imports'

export default defineEventHandler(async (event) => {
  const id = assertImportId(getRouterParam(event, 'id') || '')
  await requireImportAccess(event, id)
  return { log: await readImportLog(id) }
})
