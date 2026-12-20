import bcrypt from 'bcryptjs'
import { requireSession } from '../../utils/auth-guard'
import { changeOwnPassword, readOwnerSync, readUsersSync, verifyPasswordHash } from '../../utils/users'
import { createSessionToken, sessionCookieName, SESSION_TTL_MS } from '../../utils/session'

/** Own password (any role). Other sessions of this account are signed out; this one stays. */
export default defineEventHandler(async (event) => {
  const p = requireSession(event)
  const body = await readBody<{ currentPassword?: string; newPassword?: string }>(event).catch(() => ({}))
  const currentPassword = String(body?.currentPassword || '')
  const newPassword = String(body?.newPassword || '')

  if (!currentPassword || !newPassword) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Current password and new password are required'
    })
  }
  if (newPassword.length < 8) {
    throw createError({ statusCode: 400, statusMessage: 'New password must be at least 8 characters' })
  }
  if (currentPassword === newPassword) {
    throw createError({
      statusCode: 400,
      statusMessage: 'New password must be different from the current password'
    })
  }

  const currentHash =
    p.uid === 'owner' ? readOwnerSync()?.passwordHash : readUsersSync().find((u) => u.id === p.uid)?.passwordHash
  if (!currentHash || !(await verifyPasswordHash(currentPassword, currentHash))) {
    throw createError({ statusCode: 401, statusMessage: 'Current password is incorrect' })
  }

  await changeOwnPassword(p.uid, await bcrypt.hash(newPassword, 10))

  // Keep this browser signed in with the new session version.
  const v = p.uid === 'owner' ? readOwnerSync()?.sessionVersion || 0 : readUsersSync().find((u) => u.id === p.uid)?.sessionVersion || 0
  const config = useRuntimeConfig()
  setCookie(event, sessionCookieName(), createSessionToken({ uid: p.uid, email: p.email, v }, config.sessionSecret), {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: Math.floor(SESSION_TTL_MS / 1000)
  })
  return { ok: true }
})
