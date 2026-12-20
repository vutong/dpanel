import { requireAuth } from '../../../utils/auth-guard'
import { restartTunnel } from '../../../utils/tunnels'

export default defineEventHandler(async (event) => {
  requireAuth(event)
  const id = String(getRouterParam(event, 'id') || '').trim().toLowerCase()
  try {
    return await restartTunnel(id)
  } catch (e: unknown) {
    throw createError({ statusCode: 400, statusMessage: e instanceof Error ? e.message : 'Failed to restart tunnel' })
  }
})
