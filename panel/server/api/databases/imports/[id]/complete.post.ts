import { requireAuth } from '../../../../utils/auth-guard'
import { assertImportId, completeUpload } from '../../../../utils/db-imports'

export default defineEventHandler(async (event) => {
  requireAuth(event)
  const id = assertImportId(getRouterParam(event, 'id') || '')
  return completeUpload(id)
})
