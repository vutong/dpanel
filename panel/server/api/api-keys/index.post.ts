import { readBody } from 'h3'
import { requireAuth } from '../../utils/auth-guard'
import { createApiKey } from '../../utils/api-keys'
import { getSite, isSitePendingDelete, normalizeSiteDomain } from '../../utils/sites'

/** Every key belongs to exactly one site (isolation.md §3). Body { label, permission, siteDomain }. */
export default defineEventHandler(async (event) => {
  requireAuth(event)
  const body = await readBody<{ label?: string; permission?: string; siteDomain?: string }>(event).catch(() => ({}))
  const raw = String(body?.siteDomain || '').trim()
  if (!raw) throw createError({ statusCode: 400, statusMessage: 'Choose the site this key belongs to' })
  const site = await getSite(normalizeSiteDomain(raw))
  if (isSitePendingDelete(site)) {
    throw createError({ statusCode: 400, statusMessage: 'This site is being deleted' })
  }
  return await createApiKey({ label: body?.label, permission: body?.permission, siteDomain: site.domain })
})
