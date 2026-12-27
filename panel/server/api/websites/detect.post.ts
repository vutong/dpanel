import { readBody } from 'h3'
import { requireAuth } from '../../utils/auth-guard'
import { normalizeBranch, normalizeGithubUrl } from '../../utils/sites'
import { detectRuntime, type DetectResult } from '../../utils/runtime/detect'
import { readDraftDeployKey } from '../../utils/runtime/deploy-key-drafts'
import { probeRepo, probeToDetectInput, type RepoAccess, type RepoProbe } from '../../utils/runtime/repo-probe'

/**
 * Suggest a runtime for the Create form (manifest.md §6) by reading a few files of the GitHub
 * repository. Body { githubUrl, branch? }. Private repositories are read with the deploy key from
 * POST /api/websites/deploy-key-draft; access "denied" = no key yet, or it is not on GitHub.
 */
const ACCESS_ERRORS: Partial<Record<RepoAccess, [number, string]>> = {
  'no-branch': [404, 'Branch not found in the repository'],
  empty: [422, 'The repository is empty'],
  unreachable: [502, 'Could not reach GitHub - try again'],
  failed: [502, 'Could not read the repository - try again']
}

type DetectAnswer = DetectResult & { ok: true; access: RepoAccess; files: string[] }

export default defineEventHandler(async (event): Promise<DetectAnswer> => {
  requireAuth(event)
  const body = await readBody<{ githubUrl?: string; branch?: string }>(event).catch(
    () => ({}) as { githubUrl?: string; branch?: string }
  )
  const url = normalizeGithubUrl(String(body?.githubUrl || ''))
  const branch = normalizeBranch(body?.branch)

  let probe: RepoProbe
  try {
    probe = await probeRepo('detect', url, branch, await readDraftDeployKey(url))
  } catch (e: unknown) {
    const message = e instanceof Error && e.message ? e.message : 'Could not read the repository'
    throw createError({ statusCode: 502, statusMessage: message })
  }
  const failure = ACCESS_ERRORS[probe.access]
  if (failure) throw createError({ statusCode: failure[0], statusMessage: failure[1] })
  if (probe.access === 'denied') {
    return { ok: true, access: 'denied', runtime: null, port: null, reason: 'none', files: [] }
  }
  const { input, root } = probeToDetectInput(probe)
  return { ok: true, access: probe.access, ...detectRuntime(input), files: root.slice(0, 50) }
})
