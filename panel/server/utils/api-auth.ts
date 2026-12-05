import type { H3Event } from 'h3'
import { getHeader, getRequestIP, setHeader } from 'h3'
import {
  permissionSatisfies,
  verifyApiCredentials,
  type ApiKeyPermission,
  type ApiKeyRecord,
} from './api-keys'

/** In-memory: last failed auth attempt per IP (ms). Restart clears. */
const failedAuthByIp = new Map<string, number>()
const FAIL_WINDOW_MS = 1000

function clientIp(event: H3Event): string {
  return (
    getRequestIP(event, { xForwardedFor: true }) ||
    getHeader(event, 'x-real-ip') ||
    'unknown'
  )
}

function recordFailedAuth(event: H3Event): void {
  failedAuthByIp.set(clientIp(event), Date.now())
}

/** 401, or 429 when the same IP failed less than 1 s ago (API keys and GitHub webhooks share this). */
export function throwUnauthorized(event: H3Event): never {
  const ip = clientIp(event)
  const last = failedAuthByIp.get(ip)
  const now = Date.now()
  if (last != null && now - last < FAIL_WINDOW_MS) {
    setHeader(event, 'Retry-After', '1')
    throw createError({
      statusCode: 429,
      statusMessage: 'Too many failed authentication attempts',
    })
  }
  recordFailedAuth(event)
  throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
}

/**
 * Validate x-dpanel-api-key + x-dpanel-api-secret against panel api-keys.json.
 * Failed auth (wrong key/secret) is rate-limited to ~1 request/second per IP.
 * Valid credentials are never rate-limited (including right after a prior failure).
 * Valid credentials with insufficient permission → 403 (not rate-limited).
 */
export async function requireApiCredentials(
  event: H3Event,
  minPermission: ApiKeyPermission = 'read',
): Promise<ApiKeyRecord> {
  const apiKey = String(getHeader(event, 'x-dpanel-api-key') || '').trim()
  const apiSecret = String(getHeader(event, 'x-dpanel-api-secret') || '').trim()

  if (!apiKey || !apiSecret) {
    throwUnauthorized(event)
  }

  const record = await verifyApiCredentials(apiKey, apiSecret)
  if (!record) {
    throwUnauthorized(event)
  }

  if (!permissionSatisfies(record.permission, minPermission)) {
    throw createError({
      statusCode: 403,
      statusMessage: 'API key does not have permission for this action',
    })
  }

  return record
}

/**
 * The verified key must belong to `siteDomain` (isolation.md §3).
 * A mismatch returns 403, never 404, so callers cannot probe which sites exist.
 */
export function assertKeyForSite(record: ApiKeyRecord, siteDomain: string): void {
  const wanted = String(siteDomain || '').trim().toLowerCase()
  if (!wanted || record.siteDomain !== wanted) {
    throw createError({ statusCode: 403, statusMessage: 'API key does not belong to this site' })
  }
}

/** requireApiCredentials + assertKeyForSite, for routes with :domain in the URL. */
export async function requireSiteApiCredentials(
  event: H3Event,
  siteDomain: string,
  minPermission: ApiKeyPermission,
): Promise<ApiKeyRecord> {
  const record = await requireApiCredentials(event, minPermission)
  assertKeyForSite(record, siteDomain)
  return record
}
