import { readBody } from 'h3'
import { requireSession, requireSitePerm } from '../../utils/auth-guard'
import { listApiKeys } from '../../utils/api-keys'
import { updateApiKeyLabel } from '../../utils/api-keys'

export default defineEventHandler(async (event) => {
  requireSession(event)
  const id = String(getRouterParam(event, 'id') || '').trim()
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: 'Missing id' })
  }
  // Config permission on the key's site (owner / admin: any key).
  const key = (await listApiKeys()).find((k) => k.id === id)
  requireSitePerm(event, 'config', key?.siteDomain || '')
  const body = await readBody<{ label?: string }>(event).catch(() => ({}))
  const updated = await updateApiKeyLabel(id, String(body?.label || ''))
  return updated
})
