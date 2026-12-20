import { requireAuth } from '../../utils/auth-guard'
import { installCloudflared } from '../../utils/tunnels'

export default defineEventHandler(async (event) => {
  requireAuth(event)
  try {
    return await installCloudflared()
  } catch (e: unknown) {
    throw createError({ statusCode: 500, statusMessage: e instanceof Error ? e.message : 'cloudflared install failed' })
  }
})
