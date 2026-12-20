import { requireSession } from '../../utils/auth-guard'
import { filterBySite } from '../../utils/permissions'
import { mergeDatabasesList, readDatabasesJson } from '../../utils/cache-store'
import { runScript, scriptErrorMessage } from '../../utils/stack'

export type DatabaseEntry = {
  name: string
  user: string
  siteDomain?: string | null
  createdAt?: string | null
}

async function fetchDatabasesFromShell(): Promise<DatabaseEntry[]> {
  const out = await runScript('db-list.sh', [], 60_000)
  const rows = JSON.parse(out.trim()) as DatabaseEntry[]
  return Array.isArray(rows) ? rows : []
}

/** Live MariaDB list — no cache (business page). */
export default defineEventHandler(async (event) => {
  const principal = requireSession(event)

  try {
    const [shellRows, registryRows] = await Promise.all([
      fetchDatabasesFromShell(),
      readDatabasesJson()
    ])
    // Users: only databases of their sites with the `database` permission (no unassigned ones).
    const databases = filterBySite(
      principal,
      mergeDatabasesList(shellRows, registryRows || undefined) as DatabaseEntry[],
      (d) => d.siteDomain,
      'database'
    )
    return { databases }
  } catch (e: unknown) {
    throw createError({
      statusCode: 500,
      statusMessage: scriptErrorMessage(e)
    })
  }
})
