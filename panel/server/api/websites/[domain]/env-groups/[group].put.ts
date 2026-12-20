import { readBody } from 'h3'
import { requireSitePerm } from '../../../../utils/auth-guard'
import { assertSiteActive, getSite, normalizeSiteDomain } from '../../../../utils/sites'
import { assertGroupName, readGroupVars, writeGroupVars } from '../../../../utils/runtime/env-groups'
import { ENV_NAME_RE, parseEnvText, validateEnvVars, type EnvVars } from '../../../../utils/runtime/env-format'
import { applyActiveRelease } from '../../../../utils/runtime/deploy'
import { readRuntimeState } from '../../../../utils/runtime/state'
import { siteRuntimeId } from '../../../../utils/runtime/info'

/**
 * Change an env group without sending existing values back to the browser.
 * Body: { set?: { NAME: value }, text?: "NAME=value lines", remove?: [NAME], apply?: boolean }
 * - set / text add or replace variables, remove deletes them; other variables keep their value.
 * - apply: re-create the active release now (otherwise values apply at the next deploy).
 * Limits: 64 KB per group, names ^[A-Z_][A-Z0-9_]*$ (deploy.md §6).
 */
export default defineEventHandler(async (event) => {
  requireSitePerm(event, 'config')
  const domain = normalizeSiteDomain(decodeURIComponent(getRouterParam(event, 'domain') || ''))
  const group = String(getRouterParam(event, 'group') || '')
  assertGroupName(group)
  assertSiteActive(await getSite(domain))

  const body = await readBody<{ set?: unknown; text?: unknown; remove?: unknown; apply?: unknown }>(event).catch(
    () => ({})
  )
  const current: EnvVars = (await readGroupVars(domain, group)) ?? {}
  const next: EnvVars = { ...current }

  if (body?.text !== undefined) {
    if (typeof body.text !== 'string') throw createError({ statusCode: 400, statusMessage: 'text must be a string' })
    const parsed = parseEnvText(body.text)
    if (!parsed.ok) {
      throw createError({
        statusCode: 400,
        statusMessage: parsed.errors.map((e) => (e.line ? `line ${e.line}: ${e.message}` : e.message)).join('; ')
      })
    }
    Object.assign(next, parsed.vars)
  }
  if (body?.set !== undefined) {
    const checked = validateEnvVars(body.set)
    if (!checked.ok) throw createError({ statusCode: 400, statusMessage: checked.errors.map((e) => e.message).join('; ') })
    Object.assign(next, checked.vars)
  }
  if (body?.remove !== undefined) {
    if (!Array.isArray(body.remove)) throw createError({ statusCode: 400, statusMessage: 'remove must be an array' })
    for (const name of body.remove) {
      if (typeof name === 'string' && ENV_NAME_RE.test(name)) delete next[name]
    }
  }
  const final = validateEnvVars(next)
  if (!final.ok) throw createError({ statusCode: 400, statusMessage: final.errors.map((e) => e.message).join('; ') })

  await writeGroupVars(domain, group, final.vars)

  let applied: { accepted: true; op: 'rollback'; release: string } | null = null
  if (body?.apply === true) {
    const state = await readRuntimeState(domain, await siteRuntimeId(domain))
    if (state.activeRelease) applied = await applyActiveRelease(domain)
  }
  return { ok: true, domain, group, vars: Object.keys(final.vars).sort(), applied }
})
