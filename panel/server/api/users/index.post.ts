import { requireAdmin } from '../../utils/auth-guard'
import { createUser, toPublicUser } from '../../utils/users'

/** Body { email, password, role: 'admin' | 'user', sites?: { [domain]: SitePerm[] } }. */
export default defineEventHandler(async (event) => {
  requireAdmin(event)
  const body = await readBody<Record<string, unknown>>(event).catch(() => ({}))
  const user = await createUser({
    email: body?.email,
    password: body?.password,
    role: body?.role,
    sites: body?.sites
  })
  return { user: toPublicUser(user) }
})
