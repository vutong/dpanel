import { requireAuth } from '../../../../utils/auth-guard'
import { assertImportId, cancelImport } from '../../../../utils/db-imports'

export default defineEventHandler(async (event) => {
  requireAuth(event)
  const id = assertImportId(getRouterParam(event, 'id') || '')
  await cancelImport(id)
  return { ok: true as const }
})
