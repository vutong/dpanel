import { requireAuth } from '../../utils/auth-guard'
import { removeTunnel } from '../../utils/tunnels'

export default defineEventHandler(async (event) => {
  requireAuth(event)
  const id = String(getRouterParam(event, 'id') || '').trim().toLowerCase()
  try {
    await removeTunnel(id)
  } catch (e: unknown) {
    throw createError({ statusCode: 400, statusMessage: e instanceof Error ? e.message : 'Failed to delete tunnel' })
  }
  return { ok: true }
})
