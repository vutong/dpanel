import { requireAuth } from '../../../../utils/auth-guard'
import { assertImportId, startImport } from '../../../../utils/db-imports'

/** Start `mariadb <database> < file` in the background: { database }. */
export default defineEventHandler(async (event) => {
  requireAuth(event)
  const id = assertImportId(getRouterParam(event, 'id') || '')
  const body = await readBody<{ database?: string }>(event).catch(() => null)
  const run = await startImport(id, String(body?.database || ''))
  return { ok: true as const, import: run }
})
