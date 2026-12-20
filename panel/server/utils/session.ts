import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const COOKIE = 'dpanel_session'
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000

export function sessionCookieName() {
  return COOKIE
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
