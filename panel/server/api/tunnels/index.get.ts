import { requireAuth } from '../../utils/auth-guard'
import { listTunnelRecords, tunnelHostStatus, type TunnelHostStatus } from '../../utils/tunnels'

/** Registry + live systemd state of each tunnel on the host. */
export default defineEventHandler(async (event) => {
  requireAuth(event)
  const records = await listTunnelRecords()
  let host: TunnelHostStatus | null = null
  let hostError = ''
  try {
    host = await tunnelHostStatus()
  } catch (e: unknown) {
    hostError = e instanceof Error ? e.message : 'Could not read tunnel status'
  }
  const units = new Map((host?.units || []).map((u) => [u.id, u]))
  return {
    installed: host?.installed ?? null,
    version: host?.version || '',
    legacyService: host?.legacyService || '',
    hostError,
    tunnels: records.map((r) => ({
      ...r,
      state: host ? units.get(r.id)?.state || 'missing' : 'unknown',
      enabled: units.get(r.id)?.enabled ?? false,
      catchAll: units.get(r.id)?.catchAll || '',
      apiToken: units.get(r.id)?.apiToken ?? false
    }))
  }
})
