import { chmod, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { domainSlug, stackRoot } from '../stack'
import { GROUP_NAME_RE } from './manifest'
import { decryptString, encryptString, secretsKeyFromEnv } from './secrets'
import { parseEnvText, type EnvVars } from './env-format'

/**
 * Env groups: data/panel/site-env/<slug>/<group>.env.enc (AES-256-GCM, mode 0600).
 * Values never leave the server except through reveal (logged as a security event).
 * A plain <group>.env (written before encryption existed) is still readable; `dpanel update`
 * converts it (infra/scripts/lib/site-secrets.mjs migrate).
 */

export function siteEnvDir(domain: string): string {
  return join(stackRoot(), 'data', 'panel', 'site-env', domainSlug(domain))
}

function encPath(domain: string, group: string): string {
  return join(siteEnvDir(domain), `${group}.env.enc`)
}

function plainPath(domain: string, group: string): string {
  return join(siteEnvDir(domain), `${group}.env`)
}

export function assertGroupName(group: string): void {
  if (!GROUP_NAME_RE.test(group)) {
    throw createError({ statusCode: 400, statusMessage: 'Group name must match ^[a-z][a-z0-9-]{0,30}$' })
  }
}

export async function listExistingGroups(domain: string): Promise<string[]> {
  let names: string[] = []
  try {
    names = await readdir(siteEnvDir(domain))
  } catch {
    return []
  }
  const groups = new Set<string>()
  for (const n of names) {
    const m = /^([a-z][a-z0-9-]{0,30})\.env(?:\.enc)?$/.exec(n)
    if (m) groups.add(m[1]!)
  }
  return [...groups].sort()
}

export async function readGroupVars(domain: string, group: string): Promise<EnvVars | null> {
  assertGroupName(group)
  try {
    const raw = await readFile(encPath(domain, group), 'utf8')
    const plain = decryptString(raw, secretsKeyFromEnv())
    const parsed = JSON.parse(plain) as unknown
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
    const out: EnvVars = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string') out[k] = v
    }
    return out
  } catch (e: unknown) {
    const err = e as NodeJS.ErrnoException
    if (err.code !== 'ENOENT') {
      throw createError({
        statusCode: 500,
        statusMessage: `Cannot decrypt env group ${group}: ${e instanceof Error ? e.message : 'error'}`
      })
    }
  }
  try {
    const text = await readFile(plainPath(domain, group), 'utf8')
    const parsed = parseEnvText(text)
    return parsed.ok ? parsed.vars : {}
  } catch {
    return null
  }
}

export async function writeGroupVars(domain: string, group: string, vars: EnvVars): Promise<void> {
  assertGroupName(group)
  const dir = siteEnvDir(domain)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const target = encPath(domain, group)
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, encryptString(JSON.stringify(vars), secretsKeyFromEnv()), { mode: 0o600, encoding: 'utf8' })
  await chmod(tmp, 0o600)
  await rename(tmp, target)
  await rm(plainPath(domain, group), { force: true })
}

export async function deleteGroup(domain: string, group: string): Promise<void> {
  assertGroupName(group)
  await rm(encPath(domain, group), { force: true })
  await rm(plainPath(domain, group), { force: true })
}

/** Create empty groups that the manifest declares but that do not exist yet (isolation.md §4). */
export async function ensureGroups(domain: string, groups: string[]): Promise<string[]> {
  const existing = new Set(await listExistingGroups(domain))
  const created: string[] = []
  for (const g of groups) {
    if (existing.has(g)) continue
    await writeGroupVars(domain, g, {})
    created.push(g)
  }
  return created
}
