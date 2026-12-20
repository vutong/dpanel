import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const COOKIE = 'dpanel_session'
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000

export function sessionCookieName() {
  return COOKIE
}

const PLACEHOLDER = 'change-me-in-production'

/**
 * Secret that signs panel sessions (and derives the phpMyAdmin redeem secret). Read from the
 * container environment at runtime — PANEL_SESSION_SECRET in /opt/stack/.env (compose env_file) —
 * never baked into the build. Production without it: fail closed (nobody can sign in).
 */
export function panelSessionSecret(): string {
  const secret = String(process.env.PANEL_SESSION_SECRET || '').trim()
  if (secret && secret !== PLACEHOLDER && secret.length >= 16) return secret
  if (process.env.NODE_ENV !== 'production') return 'dpanel-dev-only-session-secret'
  throw createError({ statusCode: 500, statusMessage: 'PANEL_SESSION_SECRET is missing or too short in /opt/stack/.env' })
}

/** Signed session payload. `uid` 'owner' = auth.json; else users.json id. `v` = sessionVersion. */
export type SessionClaims = { uid: string; email: string; v: number; exp: number }

function sign(payload: string, secret: string) {
  return createHmac('sha256', secret).update(payload).digest('base64url')
}

export function createSessionToken(claims: { uid: string; email: string; v: number }, secret: string) {
  const exp = Date.now() + SESSION_TTL_MS
  const payload = Buffer.from(JSON.stringify({ ...claims, exp })).toString('base64url')
  const sig = sign(payload, secret)
  return `${payload}.${sig}`
}

/**
 * Signature + expiry only. Tokens from before multi-user (no uid) are read as the owner with
 * version 0; auth-guard still checks them against auth.json.
 */
export function verifySessionToken(token: string | undefined, secret: string): SessionClaims | null {
  if (!token) return null
  const [payload, sig] = token.split('.')
  if (!payload || !sig) return null
  const expected = sign(payload, secret)
  try {
    if (!timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null
  } catch {
    return null
  }
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Partial<SessionClaims>
    if (typeof data.exp !== 'number' || data.exp < Date.now()) return null
    if (typeof data.email !== 'string' || !data.email) return null
    return {
      uid: typeof data.uid === 'string' && data.uid ? data.uid : 'owner',
      email: data.email,
      v: typeof data.v === 'number' ? data.v : 0,
      exp: data.exp
    }
  } catch {
    return null
  }
}

export function randomToken() {
  return randomBytes(32).toString('hex')
}
