import { requireSitePerm } from '../../../../utils/auth-guard'
import { getSite, normalizeSiteDomain } from '../../../../utils/sites'
import { listExistingGroups, readGroupVars } from '../../../../utils/runtime/env-groups'
import { siteRuntimeId } from '../../../../utils/runtime/info'
import { readPlan, readRuntimeState } from '../../../../utils/runtime/state'

/**
 * Env groups of a site with variable NAMES only (deploy.md §6). Values never leave the server
 * except through POST …/reveal (security event).
 */
export default defineEventHandler(async (event) => {
  requireSitePerm(event, 'config')
  const domain = normalizeSiteDomain(decodeURIComponent(getRouterParam(event, 'domain') || ''))
  await getSite(domain)
  const runtime = await siteRuntimeId(domain)

  const state = await readRuntimeState(domain, runtime)
  const newest = [...state.releases].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
  const plan = newest ? await readPlan(domain, newest.id) : null
  const usedBy: Record<string, string[]> = {}
  for (const s of plan?.services ?? []) {
    for (const g of s.envGroups) (usedBy[g] ||= []).push(s.name)
  }

  const names = new Set([...(await listExistingGroups(domain)), ...Object.keys(usedBy)])
  const groups = []
  for (const name of [...names].sort()) {
    const vars = await readGroupVars(domain, name)
    groups.push({
      name,
      exists: vars !== null,
      vars: vars ? Object.keys(vars).sort() : [],
      usedBy: usedBy[name] ?? []
    })
  }
  return { domain, runtime, activeRelease: state.activeRelease, groups }
})
