import { getPrincipal } from '../../utils/auth-guard'
import { canDashboard, isAdminRole } from '../../utils/permissions'

/** Who is signed in + what they may do (UI only — the server checks every route itself). */
export default defineEventHandler((event) => {
  const p = getPrincipal(event)
  if (!p) return { authenticated: false, email: null, role: null, isAdmin: false, dashboard: false, sites: {} }
  return {
    authenticated: true,
    email: p.email,
    role: p.role,
    isAdmin: isAdminRole(p.role),
    dashboard: canDashboard(p),
    sites: p.sites
  }
})
