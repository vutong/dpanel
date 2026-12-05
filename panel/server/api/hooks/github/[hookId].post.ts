import { getHeader, readRawBody, setResponseStatus } from 'h3'
import { throwUnauthorized } from '../../../utils/api-auth'
import { isSitePendingDelete, isSiteSuspended, readSitesRegistry, type SiteRecord } from '../../../utils/sites'
import { requestDeploy } from '../../../utils/runtime/deploy'
import { readRuntimeSettings } from '../../../utils/runtime/state'
import { decryptString, secretsKeyFromEnv } from '../../../utils/runtime/secrets'
import { HOOK_ID_RE, parsePushPayload, verifyGithubSignature } from '../../../utils/runtime/webhook'

const MAX_BODY_BYTES = 5 * 1024 * 1024

async function siteForHook(hookId: string): Promise<{ site: SiteRecord; secret: string } | null> {
  for (const site of await readSitesRegistry().catch(() => [])) {
    if (!site.domain) continue
    const settings = await readRuntimeSettings(site.domain).catch(() => null)
    if (settings?.webhook?.hookId !== hookId) continue
    try {
      return { site, secret: decryptString(settings.webhook.secret, secretsKeyFromEnv()) }
    } catch {
      return null
    }
  }
  return null
}

/**
 * GitHub webhook (deploy.md §4): no session. Random hookId per site + X-Hub-Signature-256
 * (HMAC SHA-256, constant-time compare). Wrong id or signature → 401, rate limited per IP.
 * Only `push` to the site's branch starts a deploy; answers 202 right away.
 */
export default defineEventHandler(async (event) => {
  const hookId = String(getRouterParam(event, 'hookId') || '')
  if (!HOOK_ID_RE.test(hookId)) throwUnauthorized(event)
  // Refuse big bodies before reading them (nginx allows 64 MB for uploads).
  const declared = Number(getHeader(event, 'content-length') || 0)
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    throw createError({ statusCode: 413, statusMessage: 'Payload too large' })
  }

  const raw = await readRawBody(event, false)
  if (!raw || raw.length > MAX_BODY_BYTES) throwUnauthorized(event)

  const found = await siteForHook(hookId)
  if (!found || !verifyGithubSignature(raw, found.secret, getHeader(event, 'x-hub-signature-256'))) {
    throwUnauthorized(event)
  }
  const { site } = found

  const kind = String(getHeader(event, 'x-github-event') || '')
  if (kind === 'ping') return { ok: true, pong: true }
  if (kind !== 'push') return { ok: true, ignored: `event ${kind || 'unknown'}` }

  let payload: unknown
  try {
    payload = JSON.parse(raw.toString('utf8'))
  } catch {
    throw createError({ statusCode: 400, statusMessage: 'Body must be JSON (content type application/json)' })
  }
  const push = parsePushPayload(payload)
  if (!push) return { ok: true, ignored: 'not a branch push' }
  const wanted = site.branch || push.defaultBranch
  if (!wanted || push.branch !== wanted) return { ok: true, ignored: `branch ${push.branch}` }
  if (isSitePendingDelete(site) || isSiteSuspended(site)) return { ok: true, ignored: 'site offline' }

  const result = await requestDeploy(site.domain, { ref: push.after, source: 'webhook' })
  setResponseStatus(event, 202)
  return { ok: true, ...result }
})
