import { readBody } from 'h3'
import { requireAuth } from '../../utils/auth-guard'
import { isDomainAvailable } from '../../utils/domain-occupancy'
import { normalizeBranch, normalizeGithubUrl, normalizeSiteDomain } from '../../utils/sites'
import { parseScriptJson, runScript, scriptErrorMessage } from '../../utils/stack'
import { requestDeploy } from '../../utils/runtime/deploy'
import { createDeployKey, deployKeyAddUrl, githubRepoVisibility, publicDeployKeyView } from '../../utils/runtime/deploy-key'
import { getRuntimeInfo } from '../../../utils/runtimes'
import { forgetSiteInUsers } from '../../utils/users'

/**
 * Create a website (any available runtime). Body { domain, runtime, githubUrl?, branch?, deploy? }.
 * site-create.sh registers the site, writes an empty runtime state and a "not deployed yet" vhost.
 * With a repository dpanel makes the site's read-only SSH deploy key. A public repository (or PHP
 * without a repository) deploys right away (op "deploy"). A private repository answers
 * needsDeployKey + the public key: the admin adds it on GitHub, then clicks Deploy.
 */
export default defineEventHandler(async (event) => {
  requireAuth(event)
  const body = await readBody<{
    domain?: string
    runtime?: string
    githubUrl?: string
    branch?: string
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
  if (!(await isDomainAvailable(domain))) {
    throw createError({ statusCode: 409, statusMessage: 'This domain is already used by another site' })
  }

  // A reused domain must not inherit user permissions given for an old (purged) site.
  await forgetSiteInUsers(domain)

  const args = [domain, info.id, githubUrl, branch]
  let created: Record<string, unknown>
  try {
    created = parseScriptJson(await runScript('site-create.sh', args, 120_000))
  } catch (e: unknown) {
    throw createError({ statusCode: 500, statusMessage: scriptErrorMessage(e) || 'Failed to create website' })
  }

  let deployKey: ReturnType<typeof publicDeployKeyView> | null = null
  let deployKeyError: string | null = null
  let needsDeployKey = false
  if (githubUrl) {
    try {
      deployKey = publicDeployKeyView(await createDeployKey(domain))
    } catch (e: unknown) {
      deployKeyError = e instanceof Error && e.message ? e.message : 'Could not create the deploy key'
    }
    needsDeployKey = (await githubRepoVisibility(githubUrl)) !== 'public'
  }
  const keyInfo = { deployKey, deployKeyError, needsDeployKey, deployKeyAddUrl: deployKeyAddUrl(githubUrl) }

  const autoDeploy = body?.deploy !== false && !needsDeployKey && (githubUrl !== '' || info.id === 'php')
  if (!autoDeploy) {
    return { ...created, ok: true, domain, runtime: info.id, op: null, ...keyInfo }
  }
  const result = await requestDeploy(domain, { source: 'panel' })
  return { ...created, ok: true, domain, runtime: info.id, ...keyInfo, ...result }
})
