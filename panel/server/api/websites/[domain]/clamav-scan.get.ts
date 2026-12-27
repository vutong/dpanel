import { requireSitePerm } from '../../../utils/auth-guard'
import { queryClamav } from '../../../utils/clamav-host'
import {
  getActiveScan,
  getLastScanForDomain,
  readScanDetail,
  recordClamavScanEventsIfNeeded,
  resolveClamavScanSummary,
  type ClamavScanDetail,
  type ClamavScanSummary
} from '../../../utils/clamav-scans'
import { isAdminRole } from '../../../utils/permissions'
import { getSite } from '../../../utils/sites'

/** Without the hit list and the raw log. */
function summaryOf(scan: ClamavScanSummary): ClamavScanSummary {
  const { infected: _infected, logTail: _logTail, ...summary } = scan as ClamavScanDetail
  return summary
}

/**
 * Scan state of one site, for every account that may see the site.
 * ?id=      one scan of this site with its hits (needs `files`)
 * ?check=1  also tells if ClamAV is installed on the host (needs `files`; slow: asks the host)
 */
export default defineEventHandler(async (event) => {
  const principal = requireSitePerm(event, 'view')
  const domain = decodeURIComponent(getRouterParam(event, 'domain') || '').trim().toLowerCase()
  if (!domain) {
    throw createError({ statusCode: 400, statusMessage: 'Domain is required' })
  }

  const site = await getSite(domain)
  if (!site) {
    throw createError({ statusCode: 404, statusMessage: 'Site not found' })
  }

  const query = getQuery(event)
  const id = String(query.id || '').trim()
  if (id) {
    requireSitePerm(event, 'files')
    let detail = readScanDetail(id)
    // Scans of other sites and of all apps hold paths this account may not see.
    if (!detail || detail.domain !== domain) {
      throw createError({ statusCode: 404, statusMessage: 'Scan not found' })
    }
    if (detail.status === 'running') {
      resolveClamavScanSummary(detail)
      detail = readScanDetail(id) ?? detail
    }
    if (detail.status !== 'running') {
      detail = recordClamavScanEventsIfNeeded(id) ?? detail
    }
    const { logTail: _logTail, ...scan } = detail
    return { ok: true, scan }
  }

  let installed: boolean | undefined
  if (String(query.check || '') === '1') {
    requireSitePerm(event, 'files')
    try {
      installed = (await queryClamav('summary')).installed
    } catch {
      throw createError({ statusCode: 502, statusMessage: 'Could not check ClamAV on the host' })
    }
  }

  const active = getActiveScan()
  const activeResolved = active ? resolveClamavScanSummary(active) : null
  const globalScanRunning = activeResolved?.status === 'running'

  let activeScan: ClamavScanSummary | null = null
  if (activeResolved && globalScanRunning) {
    activeScan = summaryOf(activeResolved)
    // Do not tell a user which other website is being scanned.
    const foreign = !!activeScan.domain && activeScan.domain !== domain
    if (foreign && !isAdminRole(principal.role)) {
      activeScan = { ...activeScan, id: '', target: 'another website', domain: null, scanPath: '' }
    }
  }

  const lastScan = getLastScanForDomain(domain)

  return {
    ok: true,
    domain,
    installed,
    lastScan: lastScan ? summaryOf(lastScan) : null,
    activeScan,
    globalScanRunning
  }
})
