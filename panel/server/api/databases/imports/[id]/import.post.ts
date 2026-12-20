import { requireDatabasePerm, requireImportAccess } from '../../../../utils/db-access'
import { assertImportId, startImport } from '../../../../utils/db-imports'
import { isAdminRole } from '../../../../utils/permissions'

/**
 * Start `mariadb <database> < file` in the background: { database }. Panel users import only into
 * databases of their sites, as a temporary account limited to that database (db-import.sh).
 */
export default defineEventHandler(async (event) => {
  const id = assertImportId(getRouterParam(event, 'id') || '')
  const principal = await requireImportAccess(event, id)
  const body = await readBody<{ database?: string }>(event).catch(() => null)
  const database = String(body?.database || '').trim()
  await requireDatabasePerm(event, database)
  const run = await startImport(id, database, !isAdminRole(principal.role))
  return { ok: true as const, import: run }
})
