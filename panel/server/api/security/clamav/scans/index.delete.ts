import { requireAuth } from '../../../../utils/auth-guard'
import { clearScanHistory } from '../../../../utils/clamav-scans'

/** Clear the scan history; ?domain= only of one website. */
export default defineEventHandler((event) => {
  requireAuth(event)
  const domain = String(getQuery(event).domain || '').trim().toLowerCase()
  if (domain && !/^[a-z0-9.-]+$/.test(domain)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid domain' })
  }
  return { ok: true, cleared: clearScanHistory(domain) }
})
