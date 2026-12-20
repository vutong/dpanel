import { getPrincipal } from '../../utils/auth-guard'
import { isAdminRole } from '../../utils/permissions'

/** Who is signed in + what they may do (UI only — the server checks every route itself). */
export default defineEventHandler((event) => {
  const p = getPrincipal(event)
  if (!p) return { authenticated: false, email: null, role: null, isAdmin: false, sites: {} }
  return {
    authenticated: true,
    email: p.email,
    role: p.role,
    isAdmin: isAdminRole(p.role),
    sites: p.sites
  }
})
