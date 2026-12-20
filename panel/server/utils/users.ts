import { randomBytes } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { chmod } from 'node:fs/promises'
import { join } from 'node:path'
import bcrypt from 'bcryptjs'
import { writeRegistryAtomic } from './cache-store'
import { normalizeSitePerms, type PanelRole, type SitePermMap } from './permissions'
import { stackRoot } from './stack'

/**
 * Panel accounts besides the owner (Settings → Users): data/panel/users.json.
 * The owner stays in data/panel/auth.json (install.sh, `dpanel setpass`).
 * `sessionVersion` is bumped on password / e-mail change or disable (deleted users have none) — every
 * session carries the version it was issued with, so such changes sign the user out at once.
 */
export type UserRecord = {
  id: string
  email: string
  role: Exclude<PanelRole, 'owner'>
  passwordHash: string
  disabled: boolean
  sessionVersion: number
  /** Only used for role 'user'. */
  sites: SitePermMap
  /** Role 'user' only: may open the dashboard. */
  dashboard?: boolean
  createdAt: string
  updatedAt: string
}

export type OwnerRecord = { email: string; passwordHash: string; sessionVersion?: number }

export type PublicUser = Omit<UserRecord, 'passwordHash' | 'sessionVersion'>

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function usersPath(): string {
  return join(stackRoot(), 'data', 'panel', 'users.json')
}

function ownerPath(): string {
  return join(stackRoot(), 'data', 'panel', 'auth.json')
}

/* Sync reads with an mtime cache: requireAuth() is synchronous and runs on every request. */
const cache = new Map<string, { mtimeMs: number; size: number; data: unknown }>()

function readJsonCached<T>(path: string): T | null {
  try {
    const st = statSync(path)
    const hit = cache.get(path)
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.data as T
    const data = JSON.parse(readFileSync(path, 'utf8')) as T
    cache.set(path, { mtimeMs: st.mtimeMs, size: st.size, data })
    return data
  } catch {
    return null
  }
}

export function readOwnerSync(): OwnerRecord | null {
  const o = readJsonCached<OwnerRecord>(ownerPath())
  return o && typeof o.email === 'string' ? o : null
}

export function readUsersSync(): UserRecord[] {
  const data = readJsonCached<{ users?: UserRecord[] }>(usersPath())
  const list = Array.isArray(data?.users) ? data!.users! : []
  return list.filter((u) => u && typeof u.id === 'string' && typeof u.email === 'string')
}

async function writeUsers(users: UserRecord[]): Promise<void> {
  await writeRegistryAtomic(usersPath(), { users })
  await chmod(usersPath(), 0o600).catch(() => {})
  cache.delete(usersPath())
}

export function toPublicUser(u: UserRecord): PublicUser {
  const { passwordHash: _h, sessionVersion: _v, ...rest } = u
  return rest
}

export async function verifyPasswordHash(password: string, passwordHash: string): Promise<boolean> {
  if (!passwordHash) return false
  const hash = passwordHash.startsWith('$2') ? passwordHash : `$2y${passwordHash.slice(3)}`
  return bcrypt.compare(password, hash.replace(/^\$2y\$/, '$2a$'))
}

export function normalizeEmail(raw: unknown): string {
  const email = String(raw || '').trim().toLowerCase()
  if (!EMAIL_RE.test(email) || email.length > 200) {
    throw createError({ statusCode: 400, statusMessage: 'Enter a valid e-mail' })
  }
  return email
}

export function assertPasswordStrength(password: string): void {
  if (password.length < 8) {
    throw createError({ statusCode: 400, statusMessage: 'Password must be at least 8 characters' })
  }
  if (password.length > 200) {
    throw createError({ statusCode: 400, statusMessage: 'Password is too long' })
  }
}

function normalizeRole(raw: unknown): UserRecord['role'] {
  if (raw === 'admin' || raw === 'user') return raw
  throw createError({ statusCode: 400, statusMessage: 'Role must be admin or user' })
}

function emailTaken(email: string, exceptId?: string): boolean {
  const owner = readOwnerSync()
  if (owner && owner.email.trim().toLowerCase() === email) return true
  return readUsersSync().some((u) => u.email === email && u.id !== exceptId)
}

export async function createUser(input: {
  email: unknown
  password: unknown
  role: unknown
  sites?: unknown
  dashboard?: unknown
}): Promise<UserRecord> {
  const email = normalizeEmail(input.email)
  const password = String(input.password || '')
  assertPasswordStrength(password)
  const role = normalizeRole(input.role)
  if (emailTaken(email)) {
    throw createError({ statusCode: 409, statusMessage: 'This e-mail is already used' })
  }
  const now = new Date().toISOString()
  const user: UserRecord = {
    id: randomBytes(8).toString('hex'),
    email,
    role,
    passwordHash: await bcrypt.hash(password, 10),
    disabled: false,
    sessionVersion: 1,
    sites: role === 'user' ? normalizeSitePerms(input.sites) : {},
    dashboard: role === 'user' && input.dashboard === true,
    createdAt: now,
    updatedAt: now
  }
  await writeUsers([...readUsersSync(), user])
  return user
}

export async function updateUser(
  id: string,
  patch: { email?: unknown; password?: unknown; role?: unknown; disabled?: unknown; sites?: unknown; dashboard?: unknown }
): Promise<{ user: UserRecord; accessChanged: boolean }> {
  const users = readUsersSync()
  const idx = users.findIndex((u) => u.id === id)
  if (idx < 0) throw createError({ statusCode: 404, statusMessage: 'User not found' })
  const prev = users[idx]!
  const next: UserRecord = { ...prev, sites: { ...prev.sites } }
  let signOut = false

  if (patch.email !== undefined) {
    const email = normalizeEmail(patch.email)
    if (email !== prev.email) {
      if (emailTaken(email, id)) throw createError({ statusCode: 409, statusMessage: 'This e-mail is already used' })
      next.email = email
      signOut = true
    }
  }
  if (patch.password !== undefined && String(patch.password) !== '') {
    const password = String(patch.password)
    assertPasswordStrength(password)
    next.passwordHash = await bcrypt.hash(password, 10)
    signOut = true
  }
  if (patch.role !== undefined) {
    next.role = normalizeRole(patch.role)
  }
  if (patch.disabled !== undefined) {
    next.disabled = patch.disabled === true
  }
  if (patch.sites !== undefined) {
    next.sites = normalizeSitePerms(patch.sites)
  }
  if (patch.dashboard !== undefined) {
    next.dashboard = patch.dashboard === true
  }
  if (next.role !== 'user') {
    next.sites = {}
    next.dashboard = false
  }

  const accessChanged =
    next.role !== prev.role ||
    next.disabled !== prev.disabled ||
    JSON.stringify(next.sites) !== JSON.stringify(prev.sites)
  // Permissions are read live on every request; only identity changes end existing sessions.
  if (signOut || (next.disabled && !prev.disabled)) next.sessionVersion = (prev.sessionVersion || 0) + 1
  next.updatedAt = new Date().toISOString()
  users[idx] = next
  await writeUsers(users)
  return { user: next, accessChanged: accessChanged || signOut }
}

export async function deleteUser(id: string): Promise<UserRecord> {
  const users = readUsersSync()
  const user = users.find((u) => u.id === id)
  if (!user) throw createError({ statusCode: 404, statusMessage: 'User not found' })
  await writeUsers(users.filter((u) => u.id !== id))
  return user
}

/** Own password change (any role). Owner goes to auth.json. */
export async function changeOwnPassword(uid: string, passwordHash: string): Promise<void> {
  if (uid === 'owner') {
    const owner = readOwnerSync()
    if (!owner) throw createError({ statusCode: 500, statusMessage: 'Auth not configured — run install.sh' })
    await writeRegistryAtomic(ownerPath(), {
      ...owner,
      passwordHash,
      sessionVersion: (owner.sessionVersion || 0) + 1
    })
    await chmod(ownerPath(), 0o600).catch(() => {})
    cache.delete(ownerPath())
    return
  }
  const users = readUsersSync()
  const idx = users.findIndex((u) => u.id === uid)
  if (idx < 0) throw createError({ statusCode: 404, statusMessage: 'User not found' })
  const u = users[idx]!
  users[idx] = { ...u, passwordHash, sessionVersion: (u.sessionVersion || 0) + 1, updatedAt: new Date().toISOString() }
  await writeUsers(users)
}

/**
 * A domain was created again (or purged): drop old grants for it, so a new site with a reused
 * domain never inherits permissions given for the old one.
 */
export async function forgetSiteInUsers(domain: string): Promise<boolean> {
  const d = String(domain || '').trim().toLowerCase()
  const users = readUsersSync()
  let changed = false
  const next = users.map((u) => {
    if (!u.sites?.[d]) return u
    changed = true
    const sites = { ...u.sites }
    delete sites[d]
    return { ...u, sites, updatedAt: new Date().toISOString() }
  })
  if (changed) await writeUsers(next)
  return changed
}
