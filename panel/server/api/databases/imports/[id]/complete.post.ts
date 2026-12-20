import { requireImportAccess } from '../../../../utils/db-access'
import { assertImportId, completeUpload } from '../../../../utils/db-imports'

export default defineEventHandler(async (event) => {
  const id = assertImportId(getRouterParam(event, 'id') || '')
  await requireImportAccess(event, id)
  return completeUpload(id)
})
