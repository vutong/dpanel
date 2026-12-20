import { requireAuth } from '../../utils/auth-guard'
import { listApiKeys } from '../../utils/api-keys'

/** API keys: owner / admin only (users have no access to keys). */
export default defineEventHandler(async (event) => {
  requireAuth(event)
  return { keys: await listApiKeys() }
})
