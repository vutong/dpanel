import { getPrincipal } from '../../utils/auth-guard'
import { visibleSites } from '../../utils/permissions'

/**
 * nginx auth_request for /mariadb/ (phpMyAdmin): 204 when the panel session may use phpMyAdmin
 * (owner / admin, or Database permission on at least one site), else 401.
 */
export default defineEventHandler((event) => {
  const p = getPrincipal(event)
  const allowed = p ? visibleSites(p, 'database') : new Set<string>()
  if (!p || (allowed && allowed.size === 0)) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }
  setResponseStatus(event, 204)
  return null
})
