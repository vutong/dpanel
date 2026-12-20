import { requireImportAccess } from '../../../../utils/db-access'
import { assertImportId, cancelImport } from '../../../../utils/db-imports'

export default defineEventHandler(async (event) => {
  const id = assertImportId(getRouterParam(event, 'id') || '')
  await requireImportAccess(event, id)
  await cancelImport(id)
  return { ok: true as const }
})
