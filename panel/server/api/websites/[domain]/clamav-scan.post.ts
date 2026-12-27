import { requireSitePerm } from '../../../utils/auth-guard'
import { beginClamavScan } from '../../../utils/clamav-scans'
import { isAdminRole } from '../../../utils/permissions'
import { assertSiteActive, getSite } from '../../../utils/sites'

export default defineEventHandler(async (event) => {
  const principal = requireSitePerm(event, 'files')
  const domain = decodeURIComponent(getRouterParam(event, 'domain') || '').trim().toLowerCase()
  if (!domain) {
    throw createError({ statusCode: 400, statusMessage: 'Domain is required' })
  }

  assertSiteActive(await getSite(domain))

  let result: ReturnType<typeof beginClamavScan>
  try {
    result = beginClamavScan(domain)
  } catch (e: unknown) {
    throw createError({
      statusCode: 500,
      statusMessage: e instanceof Error ? e.message : 'Could not start scan'
    })
  }

  if (!result.accepted) {
    throw createError({
      statusCode: 409,
      // The message names the website being scanned: for admins only.
      statusMessage: (isAdminRole(principal.role) && result.message) || 'Another scan is already running'
    })
  }

  return {
    ...result,
    background: true,
    domain
  }
})
