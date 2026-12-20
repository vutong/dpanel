import { getCookie, getRouterParam, type H3Event } from 'h3'
import { panelSessionSecret, verifySessionToken, sessionCookieName } from './session'
import { canDashboard, canSite, isAdminRole, type Principal, type SitePerm } from './permissions'
import { readOwnerSync, readUsersSync } from './users'

/**
 * Resolve the signed-in account from the session cookie, or null. Checks the account still exists,
 * is not disabled and that the session version matches (password change / disable → signed out).
 * Permissions come from users.json on every request, so permission changes apply immediately.
 */
export function getPrincipal(event: H3Event): Principal | null {
  const cached = event.context.dpanelPrincipal as Principal | null | undefined
  if (cached !== undefined) return cached

  let secret = ''
  try {
    secret = panelSessionSecret()
  } catch {
    /* no secret configured: nobody is signed in (login answers the reason) */
  }
  const claims = secret ? verifySessionToken(getCookie(event, sessionCookieName()), secret) : null
  let principal: Principal | null = null
  if (claims) {
    if (claims.uid === 'owner') {
      const owner = readOwnerSync()
      if (
        owner &&
        owner.email.trim().toLowerCase() === claims.email.trim().toLowerCase() &&
        (owner.sessionVersion || 0) === claims.v
      ) {
        principal = { uid: 'owner', email: owner.email.trim().toLowerCase(), role: 'owner', sites: {} }
      }
    } else {
      const user = readUsersSync().find((u) => u.id === claims.uid)
      if (user && !user.disabled && user.sessionVersion === claims.v) {
        principal = {
          uid: user.id,
          email: user.email,
          role: user.role,
          sites: user.role === 'user' ? user.sites || {} : {},
          dashboard: user.role === 'user' && user.dashboard === true
        }
      }
    }
  }
  event.context.dpanelPrincipal = principal
  return principal
}

/** Any signed-in account (own profile, logout, presence, filtered lists). */
export function requireSession(event: H3Event): Principal {
  const p = getPrincipal(event)
  if (!p) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  return p
}

function forbidden(): never {
  throw createError({ statusCode: 403, statusMessage: 'You do not have permission for this action' })
}

/**
 * Owner / admin only — the default for every route. Routes open to users call requireSession /
 * requireSitePerm instead, so a route nobody reviewed stays closed to users. Returns the e-mail.
 */
export function requireAuth(event: H3Event): string {
  const p = requireSession(event)
  if (!isAdminRole(p.role)) forbidden()
  return p.email
}

export const requireAdmin = (event: H3Event): Principal => {
  requireAuth(event)
  return getPrincipal(event)!
}

/** Dashboard data (summary, Docker stats): owner / admin, or a user with the Dashboard permission. */
export function requireDashboard(event: H3Event): Principal {
  const p = requireSession(event)
  if (!canDashboard(p)) forbidden()
  return p
}

export function requireOwner(event: H3Event): Principal {
  const p = requireSession(event)
  if (p.role !== 'owner') forbidden()
  return p
}

function routeDomain(event: H3Event): string {
  let raw = String(getRouterParam(event, 'domain') || '')
  try {
    raw = decodeURIComponent(raw)
  } catch {
    /* keep raw */
  }
  return raw.trim().toLowerCase()
}

/**
 * Permission `perm` on a site. Without `domain`, the :domain route parameter is used.
 * Users without the permission get 403 (also for sites that do not exist — no probing).
 */
export function requireSitePerm(event: H3Event, perm: SitePerm, domain?: string): Principal {
  const p = requireSession(event)
  const d = domain !== undefined ? String(domain).trim().toLowerCase() : routeDomain(event)
  if (!canSite(p, d, perm)) forbidden()
  return p
}
