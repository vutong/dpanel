import { requireAuth } from '../../../utils/auth-guard'
import { removeTunnelApiToken } from '../../../utils/tunnels'

export default defineEventHandler(async (event) => {
  requireAuth(event)
  const id = String(getRouterParam(event, 'id') || '').trim().toLowerCase()
  try {
    await removeTunnelApiToken(id)
  } catch (e: unknown) {
    throw createError({ statusCode: 400, statusMessage: e instanceof Error ? e.message : 'Failed to remove the API token' })
  }
  return { ok: true }
})
