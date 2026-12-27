import { readBody } from 'h3'
import { requireAuth } from '../../utils/auth-guard'
import { normalizeGithubUrl } from '../../utils/sites'
import { deployKeyAddUrl, publicDeployKeyView } from '../../utils/runtime/deploy-key'
import { ensureDraftDeployKey } from '../../utils/runtime/deploy-key-drafts'
import { SecretsKeyError } from '../../utils/runtime/secrets'

/**
 * Create website: deploy key for a private repository before the site exists, so the admin can add
 * it on GitHub first. Body { githubUrl }. POST /api/websites gives the same key to the new site.
 * Only the public key is returned.
 */
export default defineEventHandler(async (event) => {
  requireAuth(event)
  const body = await readBody<{ githubUrl?: string }>(event).catch(() => ({}) as { githubUrl?: string })
  const githubUrl = normalizeGithubUrl(String(body?.githubUrl || ''))
  try {
    const record = await ensureDraftDeployKey(githubUrl)
    return { ok: true, deployKey: publicDeployKeyView(record), addUrl: deployKeyAddUrl(githubUrl) }
  } catch (e: unknown) {
    if (e instanceof SecretsKeyError) throw createError({ statusCode: 500, statusMessage: e.message })
    throw e
  }
})
