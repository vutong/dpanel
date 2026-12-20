import { requireSitePerm } from '../../utils/auth-guard'
import { isAdminRole } from '../../utils/permissions'
import { readDatabasesJson } from '../../utils/cache-store'
import { requestForceRefresh } from '../../utils/cache-meta'
import { parseScriptJson, runScript } from '../../utils/stack'
import { assertSiteActive, getSite, normalizeSiteDomain } from '../../utils/sites'

export default defineEventHandler(async (event) => {
  const body = await readBody<{
    name?: string
    siteDomain?: string
    user?: string
    password?: string
  }>(event)
  const name = (body.name || '').trim()
  const rawSiteDomain = (body.siteDomain || '').trim()
  if (!name) {
    throw createError({ statusCode: 400, statusMessage: 'Database name is required' })
  }
  if (!rawSiteDomain) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Website is required — every database must belong to a site'
    })
  }
  const siteDomain = normalizeSiteDomain(rawSiteDomain)
  const principal = requireSitePerm(event, 'database', siteDomain)
  const user = (body.user || '').trim()
  const password = typeof body.password === 'string' ? body.password : ''

  assertSiteActive(await getSite(siteDomain))

  // db-create.sh uses CREATE ... IF NOT EXISTS and re-assigns the registry row: never let a
  // database (or its user) of another site be taken over by "creating" it again.
  const registry = (await readDatabasesJson()) || []
  const existing = registry.find((r) => r.name === name)
  if (existing && (!isAdminRole(principal.role) || (existing.siteDomain && existing.siteDomain !== siteDomain))) {
    throw createError({ statusCode: 409, statusMessage: 'A database with this name already exists' })
  }
  if (!isAdminRole(principal.role)) {
    const liveNames = await runScript('db-list.sh', [], 60_000)
      .then((out) => (JSON.parse(out.trim()) as { name?: string }[]).map((r) => r.name))
      .catch(() => null)
    if (!liveNames) {
      throw createError({ statusCode: 503, statusMessage: 'Could not check existing databases — try again' })
    }
    if (liveNames.includes(name)) {
      throw createError({ statusCode: 409, statusMessage: 'A database with this name already exists' })
    }
    const dbUser = user || name
    if (registry.some((r) => r.user === dbUser && r.siteDomain !== siteDomain)) {
      throw createError({ statusCode: 409, statusMessage: 'This database user belongs to another website' })
    }
  }

  const args = [name, siteDomain]
  if (user) {
    args.push(user)
    if (password) args.push(password)
  } else if (password) {
    args.push('', password)
  }

  try {
    const out = await runScript('db-create.sh', args)
    const result = parseScriptJson(out)
    await requestForceRefresh('databases-list')
    return result
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Failed to create database'
    throw createError({ statusCode: 500, statusMessage: msg })
  }
})
