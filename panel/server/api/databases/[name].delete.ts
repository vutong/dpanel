import { requireDatabasePerm } from '../../utils/db-access'
import { isAdminRole } from '../../utils/permissions'
import { resetPanelDbAccounts } from '../../utils/pma'
import { requestForceRefresh } from '../../utils/cache-meta'
import { parseScriptJson, runScript } from '../../utils/stack'

type DbDeleteResult = {
  ok: boolean
  name?: string
  droppedUser?: string | null
  error?: string
}

export default defineEventHandler(async (event) => {
  const name = (getRouterParam(event, 'name') || '').trim()
  if (!name) {
    throw createError({ statusCode: 400, statusMessage: 'Database name is required' })
  }
  const { principal, row } = await requireDatabasePerm(event, name)

  const query = getQuery(event)
  const args = [name]
  if (query.keepUser === '1' || query.keepUser === 'true') {
    args.push('--keep-user')
  }
  const user = typeof query.user === 'string' ? query.user.trim() : ''
  // Users may only drop the database's own registered user (never root / another site's user).
  if (user && !isAdminRole(principal.role) && user !== row?.user) {
    throw createError({ statusCode: 403, statusMessage: 'You can only remove the user of this database' })
  }
  if (user) args.push(user)

  try {
    const out = await runScript('db-delete.sh', args, 60_000)
    const result = parseScriptJson<DbDeleteResult>(out)
    if (!result.ok) {
      throw createError({
        statusCode: 500,
        statusMessage: result.error || 'Failed to delete database'
      })
    }
    await requestForceRefresh('databases-list')
    // MariaDB keeps grants on a dropped name: clear panel accounts so a new DB with this name is not inherited.
    await resetPanelDbAccounts()
    return result
  } catch (e: unknown) {
    if (e && typeof e === 'object' && 'statusCode' in e) throw e
    const msg = e instanceof Error ? e.message : 'Failed to delete database'
    throw createError({ statusCode: 500, statusMessage: msg })
  }
})
