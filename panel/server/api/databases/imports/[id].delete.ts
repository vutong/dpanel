import { requireAuth } from '../../../utils/auth-guard'
import { assertImportId, deleteImport } from '../../../utils/db-imports'

export default defineEventHandler(async (event) => {
  requireAuth(event)
  const id = assertImportId(getRouterParam(event, 'id') || '')
  await deleteImport(id)
  return { ok: true as const }
})
