import type { AuthMe, SitePerm } from '~/composables/useAuthMe'

/** Pages a user (not owner / admin) may open, and the site permission each needs. */
function userAllowed(path: string, me: AuthMe): boolean {
  const sites = me.sites || {}
  const any = (perm: SitePerm) => Object.values(sites).some((l) => l.includes(perm))
  const on = (domain: string, perm: SitePerm) => !!sites[domain.toLowerCase()]?.includes(perm)

  if (path === '/' || path === '/websites' || path === '/settings/set-password') return true
  if (path.startsWith('/help')) return true
  if (path === '/settings/api-keys') return any('config')
  if (path.startsWith('/databases')) return any('database')
  if (path === '/websites/create') return false
  const m = path.match(/^\/websites\/([^/]+)(\/files)?\/?$/)
  if (m?.[1]) {
    let domain = m[1]
    try {
      domain = decodeURIComponent(domain)
    } catch {
      /* keep */
    }
    return on(domain, m[2] ? 'files' : 'view')
  }
  return false
}

export default defineNuxtRouteMiddleware(async (to) => {
  if (to.path === '/login') return

  const { data } = await useFetch<AuthMe>('/api/auth/me', { key: 'auth-me' })
  if (!data.value?.authenticated) {
    return navigateTo('/login')
  }
  if (!data.value.isAdmin && !userAllowed(to.path, data.value)) {
    return navigateTo(to.path === '/websites' ? '/' : '/websites')
  }
})
