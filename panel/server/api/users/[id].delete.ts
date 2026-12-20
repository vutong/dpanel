import { requireAdmin } from '../../utils/auth-guard'
import { dropPanelDbAccount } from '../../utils/pma'
import { deleteUser } from '../../utils/users'

export default defineEventHandler(async (event) => {
  const me = requireAdmin(event)
  const id = String(getRouterParam(event, 'id') || '').trim()
  if (id === me.uid) {
    throw createError({ statusCode: 400, statusMessage: 'You cannot delete yourself' })
  }
  const user = await deleteUser(id)
  await dropPanelDbAccount(user.id)
  return { ok: true }
})
