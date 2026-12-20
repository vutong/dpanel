import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { getRequestHeader, type H3Event } from 'h3'
import { databasesForPrincipal } from './db-access'
import { isAdminRole, type Principal } from './permissions'
import { parseScriptJson, runScript } from './stack'
import { readOwnerSync, readUsersSync } from './users'
import { panelSessionSecret } from './session'

/**
 * phpMyAdmin single sign-on (infra/phpmyadmin/dpanel-signon.php).
 * 1. /api/phpmyadmin/open (panel session) → one-time ticket, browser goes to /mariadb/dpanel-signon.php?t=…
 * 2. phpMyAdmin container → POST /api/internal/pma-redeem (shared secret, stack network only) →
 *    MariaDB login: root for owner / admin; for a user a `dpu_<id>` account that gets a new
 *    password and only the databases of their sites with the Database permission, every time.
 */
const TICKET_TTL_MS = 30_000
const tickets = new Map<string, { uid: string; exp: number }>()

function pruneTickets(now = Date.now()) {
  for (const [t, v] of tickets) if (v.exp < now) tickets.delete(t)
}

export function createPmaTicket(p: Principal): string {
  pruneTickets()
  const ticket = randomBytes(32).toString('hex')
  tickets.set(ticket, { uid: p.uid, exp: Date.now() + TICKET_TTL_MS })
  return ticket
}

export function pmaSharedSecret(): string {
  const secret = panelSessionSecret()
  return createHash('sha256').update(`dpanel-pma:${secret}`).digest('hex')
}

export function assertPmaCaller(event: H3Event): void {
  const got = Buffer.from(String(getRequestHeader(event, 'x-dpanel-pma-secret') || ''))
  const want = Buffer.from(pmaSharedSecret())
  if (got.length !== want.length || !timingSafeEqual(got, want)) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }
}

export function pmaAccountName(uid: string): string {
  return `dpu_${uid.replace(/[^a-z0-9]/g, '').slice(0, 40)}`
}

/** Current principal for a uid (fresh permissions), or null if gone / disabled. */
function principalForUid(uid: string): Principal | null {
  if (uid === 'owner') {
    const owner = readOwnerSync()
    return owner ? { uid: 'owner', email: owner.email, role: 'owner', sites: {} } : null
  }
  const user = readUsersSync().find((u) => u.id === uid)
  if (!user || user.disabled) return null
  return { uid: user.id, email: user.email, role: user.role, sites: user.role === 'user' ? user.sites || {} : {}, dashboard: user.dashboard === true }
}

/** Single use: the ticket is gone after the first call, valid or not. */
export async function redeemPmaTicket(ticket: string): Promise<{ user: string; password: string }> {
  pruneTickets()
  const entry = tickets.get(ticket)
  tickets.delete(ticket)
  if (!entry) throw createError({ statusCode: 401, statusMessage: 'Invalid or expired ticket' })
  const p = principalForUid(entry.uid)
  if (!p) throw createError({ statusCode: 401, statusMessage: 'Account not available' })

  if (isAdminRole(p.role)) {
    const password = process.env.MARIADB_ROOT_PASSWORD || ''
    if (!password) throw createError({ statusCode: 500, statusMessage: 'MARIADB_ROOT_PASSWORD missing' })
    return { user: 'root', password }
  }

  const dbs = (await databasesForPrincipal(p)).map((r) => String(r.name || '')).filter((n) => /^[a-zA-Z0-9_]+$/.test(n))
  if (!dbs.length) {
    throw createError({ statusCode: 403, statusMessage: 'No database belongs to your websites yet (ask an admin to create one)' })
  }
  let r: { ok?: boolean; user?: string; password?: string; error?: string }
  try {
    const out = await runScript('db-scoped-account.sh', ['grant', pmaAccountName(p.uid), dbs.join(',')], 60_000)
    r = parseScriptJson<typeof r>(out)
  } catch (e: unknown) {
    // Script exits 1 with {"ok":false,"error":…} on stdout: show that reason, not a bare 500.
    const msg = e instanceof Error ? e.message : String(e)
    console.error('[pma-redeem] db-scoped-account.sh failed:', msg)
    const m = msg.match(/"error":"([^"]*)"/)
    throw createError({ statusCode: 500, statusMessage: (m?.[1] || msg || 'Could not prepare the MariaDB account').slice(0, 200) })
  }
  if (!r.ok || !r.user || !r.password) {
    throw createError({ statusCode: 500, statusMessage: r.error || 'Could not prepare the MariaDB account' })
  }
  return { user: r.user, password: r.password }
}

/** Remove one user's phpMyAdmin account (permission change, disable, delete). Ignores errors. */
export async function dropPanelDbAccount(uid: string): Promise<void> {
  if (uid === 'owner') return
  try {
    await runScript('db-scoped-account.sh', ['drop', pmaAccountName(uid)], 60_000)
  } catch {
    /* recreated with the right grants on next phpMyAdmin open */
  }
}

/** Remove every user's phpMyAdmin account (a database was dropped). Ignores errors. */
export async function resetPanelDbAccounts(): Promise<void> {
  try {
    await runScript('db-scoped-account.sh', ['drop-all', 'dpu_'], 60_000)
  } catch {
    /* best effort */
  }
}
