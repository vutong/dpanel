import { readBody, setResponseStatus } from 'h3'
import { requireSitePerm } from '../../../utils/auth-guard'
import { assertSiteActive, getSite, normalizeSiteDomain, updateSiteSource } from '../../../utils/sites'
import { requestDeploy } from '../../../utils/runtime/deploy'

/**
 * Start a deploy from the panel (deploy.md §4). Body: { ref?, tag?, githubUrl?, branch? }.
 * githubUrl / branch are saved on the site first. Private repositories are read with the site's
 * deploy key (Integrations → Deploy key). Returns 202; progress via /operation and /log?op=deploy.
 */
export default defineEventHandler(async (event) => {
  requireSitePerm(event, 'deploy')
  const domain = normalizeSiteDomain(decodeURIComponent(getRouterParam(event, 'domain') || ''))
  const body = await readBody<{
    ref?: string
    tag?: string
    githubUrl?: string
    branch?: string
  }>(event).catch(() => ({}))

  assertSiteActive(await getSite(domain))

  const source: { githubUrl?: string; branch?: string } = {}
  if (typeof body?.githubUrl === 'string' && body.githubUrl.trim()) source.githubUrl = body.githubUrl
  if (typeof body?.branch === 'string') source.branch = body.branch
  if (source.githubUrl !== undefined || source.branch !== undefined) await updateSiteSource(domain, source)

  const result = await requestDeploy(domain, {
    ref: body?.ref ?? null,
    tag: body?.tag ?? null,
    source: 'panel'
  })
  setResponseStatus(event, 202)
  return { ok: true, domain, ...result }
})
