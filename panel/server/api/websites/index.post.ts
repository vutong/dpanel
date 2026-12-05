import { readBody } from 'h3'
import { requireAuth } from '../../utils/auth-guard'
import { isDomainAvailable } from '../../utils/domain-occupancy'
import { normalizeBranch, normalizeGithubUrl, normalizeSiteDomain } from '../../utils/sites'
import { parseScriptJson, runScript, scriptErrorMessage } from '../../utils/stack'
import { requestDeploy } from '../../utils/runtime/deploy'
import { getRuntimeInfo } from '../../../utils/runtimes'

/**
 * Create a website (any available runtime). Body { domain, runtime, githubUrl?, branch?, githubToken?, deploy? }.
 * site-create.sh registers the site, writes an empty runtime state and a "not deployed yet" vhost.
 * With a repository (or for PHP) the first deploy starts right away (op "deploy", 202-style answer).
 */
export default defineEventHandler(async (event) => {
  requireAuth(event)
  const body = await readBody<{
    domain?: string
    runtime?: string
    githubUrl?: string
    branch?: string
    githubToken?: string
    deploy?: boolean
  }>(event).catch(() => ({}))

  const domain = normalizeSiteDomain(String(body?.domain || ''))
  const runtime = String(body?.runtime || '').trim().toLowerCase()
  const info = getRuntimeInfo(runtime)
  if (!info || !info.available) {
    throw createError({ statusCode: 400, statusMessage: 'Choose an available runtime (see Help → Choose a runtime)' })
  }
  const githubUrl = String(body?.githubUrl || '').trim() ? normalizeGithubUrl(String(body?.githubUrl)) : ''
  const branch = normalizeBranch(body?.branch)
  const githubToken = String(body?.githubToken || '').trim()
  if (!(await isDomainAvailable(domain))) {
    throw createError({ statusCode: 409, statusMessage: 'This domain is already used by another site' })
  }

  const args = [domain, info.id, githubUrl, branch]
  let created: Record<string, unknown>
  try {
    created = parseScriptJson(await runScript('site-create.sh', args, 120_000))
  } catch (e: unknown) {
    throw createError({ statusCode: 500, statusMessage: scriptErrorMessage(e) || 'Failed to create website' })
  }

  const autoDeploy = body?.deploy !== false && (githubUrl !== '' || info.id === 'php')
  if (!autoDeploy) {
    return { ...created, ok: true, domain, runtime: info.id, op: null }
  }
  const result = await requestDeploy(domain, { source: 'panel', githubToken: githubToken || undefined })
  return { ...created, ok: true, domain, runtime: info.id, ...result }
})
