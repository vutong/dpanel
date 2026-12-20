import { getRequestIP } from 'h3'
import { createSessionToken, panelSessionSecret, sessionCookieName, SESSION_TTL_MS } from '../../utils/session'
import {
  assertLoginAllowed,
  clearLoginFailures,
  recordLoginFailure
} from '../../utils/login-rate-limit'
import { appendSecurityEvent } from '../../utils/security-events'
import bcrypt from 'bcryptjs'
import { readOwnerSync, readUsersSync, verifyPasswordHash } from '../../utils/users'

/** Compared when the e-mail is unknown, so response time does not reveal which e-mails exist. */
const DUMMY_HASH = bcrypt.hashSync('dpanel-dummy-password', 10)

/** Owner (auth.json) or a panel user (users.json). Same error for unknown e-mail and bad password. */
export default defineEventHandler(async (event) => {
  const body = await readBody<{ email?: string; password?: string }>(event).catch(() => ({}))
  const email = String(body?.email || '').trim().toLowerCase()
  const password = String(body?.password || '')

  if (!email || !password) {
    throw createError({ statusCode: 400, statusMessage: 'Email and password are required' })
  }

  assertLoginAllowed(event, email)

  const owner = readOwnerSync()
  if (!owner) {
    throw createError({ statusCode: 500, statusMessage: 'Auth not configured — run install.sh' })
  }
  panelSessionSecret() // fail early (500) when PANEL_SESSION_SECRET is missing

  let claims: { uid: string; email: string; v: number } | null = null
  let disabled = false
  if (owner.email.trim().toLowerCase() === email) {
    if (await verifyPasswordHash(password, owner.passwordHash)) {
      claims = { uid: 'owner', email, v: owner.sessionVersion || 0 }
    }
  } else {
    const user = readUsersSync().find((u) => u.email === email)
    const ok = await verifyPasswordHash(password, user?.passwordHash || DUMMY_HASH)
    if (user && ok) {
      if (user.disabled) disabled = true
      else claims = { uid: user.id, email, v: user.sessionVersion }
    }
  }

  if (disabled) {
    throw createError({ statusCode: 403, statusMessage: 'This account is disabled' })
  }
  if (!claims) {
    recordLoginFailure(event, email)
    appendSecurityEvent({
      kind: 'login_brute',
      source: 'panel_login',
      ip: getRequestIP(event, { xForwardedFor: true }) || null,
      action: 'failed_attempt',
      detail: 'Invalid e-mail or password on panel login'
    })
    throw createError({ statusCode: 401, statusMessage: 'Invalid email or password' })
  }

  clearLoginFailures(event, email)

  setCookie(event, sessionCookieName(), createSessionToken(claims, panelSessionSecret()), {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: Math.floor(SESSION_TTL_MS / 1000)
  })

  return { ok: true, email }
})
