import { readBody } from 'h3'
import { requireAuth } from '../../../utils/auth-guard'
import { setTunnelApiToken } from '../../../utils/tunnels'

/** Body { apiToken } — sets the catch-all rule at Cloudflare; the token is saved only when that works. */
export default defineEventHandler(async (event) => {
  requireAuth(event)
  const id = String(getRouterParam(event, 'id') || '').trim().toLowerCase()
  const body = await readBody<{ apiToken?: string }>(event).catch(() => ({}) as { apiToken?: string })
  try {
    return await setTunnelApiToken(id, String(body?.apiToken || ''))
  } catch (e: unknown) {
    throw createError({ statusCode: 400, statusMessage: e instanceof Error ? e.message : 'Failed to set the catch-all rule' })
  }
})
