import { requireAdmin } from '../../utils/auth-guard'
import { dropPanelDbAccount } from '../../utils/pma'
import { toPublicUser, updateUser } from '../../utils/users'

/** Body: any of { email, password, role, disabled, sites, dashboard }. An admin cannot lock themselves out. */
export default defineEventHandler(async (event) => {
  const me = requireAdmin(event)
  const id = String(getRouterParam(event, 'id') || '').trim()
  const body = await readBody<Record<string, unknown>>(event).catch(() => ({}))
  if (id === me.uid && ((body?.role !== undefined && body.role !== me.role) || body?.disabled === true)) {
    throw createError({ statusCode: 400, statusMessage: 'You cannot change your own role or disable yourself' })
  }
  const { user, accessChanged } = await updateUser(id, {
    email: body?.email,
    password: body?.password,
    role: body?.role,
    disabled: body?.disabled,
    sites: body?.sites,
    dashboard: body?.dashboard
  })
  // phpMyAdmin account: re-created with the new grants on next open.
  if (accessChanged) await dropPanelDbAccount(user.id)
  return { user: toPublicUser(user) }
})
