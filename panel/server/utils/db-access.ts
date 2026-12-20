import type { H3Event } from 'h3'
import { requireSession } from './auth-guard'
import { readDatabasesJson, type DatabaseRegistryRow } from './cache-store'
import { readImportMeta, type DbImportMeta } from './db-imports'
import { canSite, isAdminRole, visibleSites, type Principal } from './permissions'

function forbidden(): never {
  throw createError({ statusCode: 403, statusMessage: 'You do not have permission for this database' })
}

export async function databaseRow(name: string): Promise<DatabaseRegistryRow | null> {
  const rows = (await readDatabasesJson()) || []
  return rows.find((r) => r.name === name) || null
}

/** Databases (registry rows) whose site grants `database` to this account. */
export async function databasesForPrincipal(p: Principal): Promise<DatabaseRegistryRow[]> {
  const rows = (await readDatabasesJson()) || []
  const allowed = visibleSites(p, 'database')
  if (!allowed) return rows
  return rows.filter((r) => r.name && r.siteDomain && allowed.has(String(r.siteDomain).toLowerCase()))
}

/**
 * Database `name` must belong to a site where the account has `database`. Owner / admin: any.
 * A database without a site (older data) is owner / admin only.
 */
export async function requireDatabasePerm(
  event: H3Event,
  name: string
): Promise<{ principal: Principal; row: DatabaseRegistryRow | null }> {
  const principal = requireSession(event)
  const row = await databaseRow(name)
  if (isAdminRole(principal.role)) return { principal, row }
  if (!row?.siteDomain || !canSite(principal, row.siteDomain, 'database')) forbidden()
  return { principal, row }
}

/** Any database permission at all (import page, phpMyAdmin button). */
export function requireAnyDatabasePerm(event: H3Event): Principal {
  const principal = requireSession(event)
  const allowed = visibleSites(principal, 'database')
  if (allowed && allowed.size === 0) forbidden()
  return principal
}

/** Owner / admin: every upload; users: only their own. */
export function canSeeImport(p: Principal, meta: Pick<DbImportMeta, 'ownerUid'>): boolean {
  return isAdminRole(p.role) || (meta.ownerUid || 'owner') === p.uid
}

export async function requireImportAccess(event: H3Event, id: string): Promise<Principal> {
  const principal = requireAnyDatabasePerm(event)
  const meta = await readImportMeta(id)
  if (!canSeeImport(principal, meta)) {
    throw createError({ statusCode: 404, statusMessage: 'Uploaded file not found' })
  }
  return principal
}
