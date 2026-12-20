import { requireAdmin } from '../../utils/auth-guard'
import { readOwnerSync, readUsersSync, toPublicUser } from '../../utils/users'

/** Settings → Users (owner / admin). The owner is listed read-only. */
export default defineEventHandler((event) => {
  const me = requireAdmin(event)
  const owner = readOwnerSync()
  return {
    me: { uid: me.uid, role: me.role },
    owner: owner ? { email: owner.email.trim().toLowerCase() } : null,
    users: readUsersSync().map(toPublicUser)
  }
})
