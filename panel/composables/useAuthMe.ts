/**
 * Signed-in account + permissions for the UI (hide menus / buttons). The server checks every
 * request itself; this only avoids showing actions that would answer 403.
 * Data comes from the 'auth-me' fetch done by middleware/auth.global.ts on every navigation.
 */
export type SitePerm = 'view' | 'deploy' | 'config' | 'files' | 'database' | 'delete'

export type AuthMe = {
  authenticated: boolean
  email: string | null
  role: 'owner' | 'admin' | 'user' | null
  isAdmin: boolean
  /** May open the dashboard (always true for owner / admin). */
  dashboard: boolean
  sites: Record<string, SitePerm[]>
}

export function useAuthMe() {
  const { data } = useNuxtData<AuthMe>('auth-me')
  const me = computed(() => data.value ?? null)
  const isAdmin = computed(() => !!me.value?.isAdmin)
  const canDashboard = computed(() => isAdmin.value || !!me.value?.dashboard)

  function can(domain: string | null | undefined, perm: SitePerm): boolean {
    if (isAdmin.value) return true
    const d = String(domain || '').trim().toLowerCase()
    return !!me.value?.sites?.[d]?.includes(perm)
  }

  /** Has `perm` on at least one site (or is admin). */
  function canAny(perm: SitePerm): boolean {
    if (isAdmin.value) return true
    return Object.values(me.value?.sites || {}).some((list) => list.includes(perm))
  }

  return { me, isAdmin, canDashboard, can, canAny }
}
