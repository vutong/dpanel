import { readBody } from 'h3'
import { requireAuth } from '../../utils/auth-guard'
import { addTunnel } from '../../utils/tunnels'

/** Body { email, token, apiToken? } — token may be the bare token or the full `cloudflared service install …` line. */
export default defineEventHandler(async (event) => {
  requireAuth(event)
  const body = await readBody<{ email?: string; token?: string; apiToken?: string }>(event).catch(() => ({}))
  try {
    return await addTunnel({
      email: String(body?.email || ''),
      token: String(body?.token || ''),
      apiToken: String(body?.apiToken || '')
    })
  } catch (e: unknown) {
    throw createError({ statusCode: 400, statusMessage: e instanceof Error ? e.message : 'Failed to add tunnel' })
  }
})
