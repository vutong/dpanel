import { requireSession } from '../../utils/auth-guard'
import { listApiKeys } from '../../utils/api-keys'
import { filterBySite } from '../../utils/permissions'

/** Users: keys of sites where they have the Config permission. */
export default defineEventHandler(async (event) => {
  const principal = requireSession(event)
  const keys = filterBySite(principal, await listApiKeys(), (k) => k.siteDomain, 'config')
  return { keys }
})
