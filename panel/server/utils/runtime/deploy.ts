import { execFile } from 'node:child_process'
import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { readSiteResources } from '../site-resources'
import { getSite, readSitesRegistry, isSitePendingDelete, isSiteSuspended } from '../sites'
import {
  appendSiteOpLog,
  beginRuntimeOp,
  hasInProcessOp,
  isSiteOpProcessAlive,
  markInProcessOp,
  runScriptToLog,
  siteAppDir,
  siteOpStatusPath,
  stackRoot,
  writeSiteOpStatus
} from '../stack'
import { ensureGroups } from './env-groups'
import { ensureDeployKey } from './deploy-key'
import { DOTENV_MAX_BYTES, parseDotenv } from './dotenv'
import { parseManifest, MANIFEST_MAX_BYTES } from './manifest'
import { otherColor, releaseId, RELEASE_ID_RE, fileSlug } from './names'
import { makeRepoPathChecker, nodePresetPlan, phpPresetPlan, planFromManifest, type PlanInput } from './plan'
import { splitResources } from './resources'
import { encryptString, secretsKeyFromEnv } from './secrets'
import {
  clearPendingDeploy,
  planPath,
  planRelPath,
  readPendingDeploy,
  readPlan,
  readRuntimeState,
  siteRuntimeSubdir,
  writePendingDeploy,
  writePlan,
  writeRuntimeState
} from './state'
import { GIT_REF_RE, IMAGE_TAG_RE } from './webhook'
import { getRuntimeInfo, isRuntimeId } from '../../../utils/runtimes'
import type { DeploySource, ManifestError, Plan, RuntimeId } from './types'

const execFileAsync = promisify(execFile)

/**
 * Deploy orchestration (deploy.md §2, §4). Steps 1–2 (git, dpanel.yml → plan) run here because
 * manifest validation lives only in TypeScript; steps 3–10 run in infra/scripts/site-deploy.sh.
 * One op per site; a request while busy is stored as the single pending request.
 */

export type DeployRequest = {
  ref?: string | null
  tag?: string | null
  source: DeploySource
}

export type DeployRequestResult = { accepted: true; queued: boolean; op: 'deploy' }

async function siteRuntime(domain: string): Promise<RuntimeId> {
  const site = await getSite(domain)
  if (!isRuntimeId(site.runtime)) {
    throw createError({ statusCode: 400, statusMessage: `Unknown runtime "${site.runtime}" for ${domain}` })
  }
  return site.runtime
}

export function validateDeployRequest(req: { ref?: unknown; tag?: unknown }): { ref: string | null; tag: string | null } {
  const ref = typeof req.ref === 'string' && req.ref.trim() ? req.ref.trim().toLowerCase() : null
  const tag = typeof req.tag === 'string' && req.tag.trim() ? req.tag.trim() : null
  if (ref !== null && !GIT_REF_RE.test(ref)) {
    throw createError({ statusCode: 400, statusMessage: 'ref must be a commit sha (7–40 hex chars)' })
  }
  if (tag !== null && !IMAGE_TAG_RE.test(tag)) {
    throw createError({ statusCode: 400, statusMessage: 'tag must match ^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$' })
  }
  return { ref, tag }
}

async function siteOpRunning(domain: string): Promise<boolean> {
  if (hasInProcessOp(domain)) return true
  try {
    const raw = JSON.parse(await readFile(siteOpStatusPath(domain), 'utf8')) as { status?: string }
    if (raw.status !== 'running') return false
  } catch {
    return false
  }
  return isSiteOpProcessAlive(domain)
}

/** Panel button, webhook, CI: start now, or queue one pending request (latest wins). */
export async function requestDeploy(domain: string, req: DeployRequest): Promise<DeployRequestResult> {
  const site = await getSite(domain)
  if (isSitePendingDelete(site) || isSiteSuspended(site)) {
    throw createError({ statusCode: 409, statusMessage: 'Site is suspended or pending delete' })
  }
  await siteRuntime(domain)
  const { ref, tag } = validateDeployRequest(req)
  if (await siteOpRunning(domain)) {
    await writePendingDeploy(domain, { ref, tag, source: req.source, requestedAt: new Date().toISOString() })
    return { accepted: true, queued: true, op: 'deploy' }
  }
  void runDeploy(domain, { ref, tag, source: req.source })
  return { accepted: true, queued: false, op: 'deploy' }
}

function logErrors(domain: string, errors: ManifestError[]): void {
  for (const e of errors) appendSiteOpLog(domain, 'deploy', `  ✗ ${e.path || 'dpanel.yml'}: ${e.message}`)
}

async function gitHead(appDir: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('git', ['-c', `safe.directory=${appDir}`, '-C', appDir, 'rev-parse', 'HEAD'], {
      timeout: 15_000
    })
    const sha = stdout.trim()
    return /^[0-9a-f]{40}$/.test(sha) ? sha : null
  } catch {
    return null
  }
}

function readManifestText(appDir: string): { text: string } | { error: string } {
  const path = join(appDir, 'dpanel.yml')
  let st
  try {
    st = lstatSync(path)
  } catch {
    return { error: 'No dpanel.yml at the repo root — see Help → dpanel.yml' }
  }
  if (st.isSymbolicLink() || !st.isFile()) return { error: 'dpanel.yml must be a regular file (not a symlink)' }
  if (st.size > MANIFEST_MAX_BYTES) return { error: 'dpanel.yml is larger than 64 KB' }
  return { text: readFileSync(path, 'utf8') }
}

type RepoDotenv = { envelope: string | null; count: number; skippedLines: number[] } | { error: string }

/**
 * Repo `.env` → encrypted snapshot for the plan (isolation.md §4.1), so rollback / apply use the
 * values of the release's own commit. Only for plans with a service built from the repo.
 * A symlink is refused: it could point at a file outside the repo (e.g. the stack .env).
 */
function snapshotRepoDotenv(appDir: string, plan: Plan): RepoDotenv {
  const none = { envelope: null, count: 0, skippedLines: [] }
  if (!plan.services.some((s) => s.repoEnv)) return none
  const path = join(appDir, '.env')
  let st
  try {
    st = lstatSync(path)
  } catch {
    return none
  }
  if (st.isSymbolicLink() || !st.isFile()) return { error: '.env must be a regular file (not a symlink)' }
  if (st.size > DOTENV_MAX_BYTES) return { error: '.env is larger than 64 KB' }
  const parsed = parseDotenv(readFileSync(path, 'utf8'))
  if (!parsed.ok) return { error: parsed.error }
  const count = Object.keys(parsed.vars).length
  if (count === 0) return { ...none, skippedLines: parsed.skippedLines }
  return {
    envelope: encryptString(JSON.stringify(parsed.vars), secretsKeyFromEnv()),
    count,
    skippedLines: parsed.skippedLines
  }
}

type BuildPlanResult = { ok: true; plan: Plan } | { ok: false; message: string; errors: ManifestError[] }

/** Step 2: preset (node, php) or dpanel.yml → plan for `input.appDir`. Warnings go to the deploy log. */
function buildPlan(domain: string, runtime: RuntimeId, input: PlanInput): BuildPlanResult {
  let result: { ok: true; plan: Plan } | { ok: false; errors: ManifestError[] }
  if (runtime === 'node') result = nodePresetPlan(input)
  else if (runtime === 'php') result = phpPresetPlan(input)
  else {
    const read = readManifestText(input.appDir)
    if ('error' in read) return { ok: false, message: read.error, errors: [{ path: '', message: read.error }] }
    const parsed = parseManifest(read.text, makeRepoPathChecker(input.appDir))
    for (const w of parsed.warnings) appendSiteOpLog(domain, 'deploy', `  ! ${w.path}: ${w.message}`)
    if (!parsed.ok) {
      return { ok: false, message: `dpanel.yml has ${parsed.errors.length} error(s)`, errors: parsed.errors }
    }
    if (parsed.manifest.runtime !== runtime) {
      const msg = `Site runtime is ${runtime} but dpanel.yml says ${parsed.manifest.runtime}`
      return { ok: false, message: msg, errors: [{ path: 'runtime', message: msg }] }
    }
    result = planFromManifest(parsed.manifest, input)
  }
  if (!result.ok) {
    return { ok: false, message: `Configuration has ${result.errors.length} error(s)`, errors: result.errors }
  }
  return result
}

async function failDeploy(domain: string, runtime: RuntimeId, message: string, errors: ManifestError[] = []): Promise<void> {
  if (errors.length) {
    const state = await readRuntimeState(domain, runtime)
    state.lastErrors = errors
    await writeRuntimeState(domain, state)
    logErrors(domain, errors)
  }
  appendSiteOpLog(domain, 'deploy', `ERROR: ${message}`)
  writeSiteOpStatus(domain, 'deploy', 'error', message)
}

async function runDeploy(
  domain: string,
  req: DeployRequest & { ref: string | null; tag: string | null },
  opts: { continueLog?: string } = {}
): Promise<void> {
  markInProcessOp(domain, true)
  // Runtime switch continues its own op: same log, no new "Starting deploy…".
  const logPath = opts.continueLog ?? beginRuntimeOp(domain, 'deploy', 'Starting deploy…')
  let runtime: RuntimeId = 'docker'
  try {
    const site = await getSite(domain)
    runtime = await siteRuntime(domain)
    const appDir = siteAppDir(domain)
    appendSiteOpLog(domain, 'deploy', `deploy ${domain} (runtime ${runtime}, source ${req.source})`)

    // Step 1 — code. Image runtime still pulls the repo when one is configured (dpanel.yml lives there).
    if (site.githubUrl) {
      writeSiteOpStatus(domain, 'deploy', 'running', 'Fetching code…')
      // Private repos are read with the site's deploy key (made here for sites created before keys).
      try {
        const { record, created } = await ensureDeployKey(domain)
        if (created) {
          appendSiteOpLog(domain, 'deploy', `Created a deploy key (${record.fingerprint}) — for a private repository add it on GitHub: site → Integrations → Deploy key`)
        }
      } catch (e: unknown) {
        appendSiteOpLog(domain, 'deploy', `Deploy key not available (${e instanceof Error ? e.message : 'error'}) — public repositories still work`)
      }
      const env: Record<string, string> = {}
      if (site.branch) env.DPANEL_GIT_BRANCH = site.branch
      const code = await runScriptToLog('site-git-sync.sh', [domain, req.ref || ''], logPath, env)
      if (code !== 0) {
        await failDeploy(domain, runtime, 'git fetch / checkout failed — see log')
        return
      }
    }
    const commit = site.githubUrl ? await gitHead(appDir) : null

    // Step 2 — dpanel.yml (or preset) → plan.
    writeSiteOpStatus(domain, 'deploy', 'running', 'Checking configuration…')
    const state = await readRuntimeState(domain, runtime)
    const resources = await readSiteResources(domain)
    let tag = req.tag
    if (runtime === 'image' && !tag) {
      const last = [...state.releases].reverse().find((r) => r.tag)
      tag = last?.tag ?? null
      if (tag) appendSiteOpLog(domain, 'deploy', `No tag given — reusing last tag ${tag}`)
    }
    const now = new Date()
    const release = releaseId(now, runtime === 'image' ? tag : commit)
    if (!RELEASE_ID_RE.test(release)) {
      await failDeploy(domain, runtime, 'Could not build a release id')
      return
    }
    const input: PlanInput = {
      domain,
      slug: fileSlug(domain),
      nameSlug: state.nameSlug,
      stackRoot: stackRoot(),
      appDir,
      release,
      commit,
      tag,
      ceiling: { memoryMb: resources.memoryMb, cpuLimit: resources.cpuLimit },
      now
    }

    const result = buildPlan(domain, runtime, input)
    if (!result.ok) {
      await failDeploy(domain, runtime, result.message, result.errors)
      return
    }
    const plan = result.plan

    const dotenv = snapshotRepoDotenv(appDir, plan)
    if ('error' in dotenv) {
      await failDeploy(domain, runtime, dotenv.error, [{ path: '.env', message: dotenv.error }])
      return
    }
    plan.dotenv = dotenv.envelope
    if (dotenv.skippedLines.length) {
      appendSiteOpLog(domain, 'deploy', `  ! .env: skipped line(s) ${dotenv.skippedLines.join(', ')} (not KEY=value)`)
    }
    if (dotenv.count) {
      appendSiteOpLog(domain, 'deploy', `Loaded ${dotenv.count} variable(s) from .env — env groups on the site page override them`)
    }

    const groups =[...new Set(plan.services.flatMap((s) => s.envGroups))]
    const created = await ensureGroups(domain, groups)
    if (created.length) appendSiteOpLog(domain, 'deploy', `Created empty env group(s): ${created.join(', ')} — add values on the site page`)

    await writePlan(plan)
    const color = runtime === 'php' ? 'blue' : otherColor(state.activeColor)
    // Only one op per site runs, so a release still "building"/"starting" was cut off by a crash or
    // restart (same job as `dpanel_runtime.py fail-running`). Mark it failed so pruning can drop it.
    for (const r of state.releases) {
      if (r.status === 'building' || r.status === 'starting') {
        r.status = 'failed'
        r.error = 'Interrupted (panel or VPS restarted during the deploy)'
      }
    }
    state.releases = state.releases.filter((r) => r.id !== release)
    state.releases.push({
      id: release,
      commit,
      tag,
      color,
      status: 'building',
      createdAt: now.toISOString(),
      images: Object.fromEntries(plan.services.map((s) => [s.name, s.image])),
      plan: planRelPath(release)
    })
    state.lastErrors = []
    await writeRuntimeState(domain, state)

    // Steps 3–10.
    writeSiteOpStatus(domain, 'deploy', 'running', 'Building…')
    const code = await runScriptToLog('site-deploy.sh', [domain, release], logPath)
    if (code !== 0) await markStillRunningAsError(domain, 'deploy', 'Deploy failed — see log')
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Deploy failed'
    await failDeploy(domain, runtime, msg)
  } finally {
    markInProcessOp(domain, false)
    void runPendingIfAny(domain)
  }
}

async function markStillRunningAsError(domain: string, op: 'deploy' | 'rollback', message: string): Promise<void> {
  try {
    const raw = JSON.parse(await readFile(siteOpStatusPath(domain), 'utf8')) as { status?: string }
    if (raw.status === 'running') writeSiteOpStatus(domain, op, 'error', message)
  } catch {
    writeSiteOpStatus(domain, op, 'error', message)
  }
}

async function runPendingIfAny(domain: string): Promise<void> {
  const pending = await readPendingDeploy(domain)
  if (!pending) return
  await clearPendingDeploy(domain)
  try {
    const site = await getSite(domain)
    if (isSitePendingDelete(site) || isSiteSuspended(site)) return
  } catch {
    return
  }
  if (await siteOpRunning(domain)) {
    await writePendingDeploy(domain, pending)
    return
  }
  void runDeploy(domain, { ref: pending.ref, tag: pending.tag, source: pending.source })
}

/**
 * Split the current site ceiling again between the services of a saved plan (resources changed
 * after that release was built). Returns errors when declared values no longer fit.
 */
export async function refreshPlanLimits(
  domain: string,
  release: string,
  opts: { ceiling?: { memoryMb: number; cpuLimit: number }; dryRun?: boolean } = {}
): Promise<ManifestError[]> {
  const plan = await readPlan(domain, release)
  if (!plan) return [{ path: '', message: 'Plan of this release was removed' }]
  if (!plan.services.length) return []
  const ceiling = opts.ceiling ?? (await readSiteResources(domain))
  const split = splitResources(
    plan.services.map((s) => ({ name: s.name, memoryMb: s.declared?.memoryMb ?? null, cpus: s.declared?.cpus ?? null })),
    { memoryMb: ceiling.memoryMb, cpuLimit: ceiling.cpuLimit }
  )
  if (split.errors.length) return split.errors
  if (opts.dryRun) return []
  plan.services = plan.services.map((s) => ({ ...s, resources: split.limits[s.name] ?? { memoryMb: null, cpus: null } }))
  await writePlan(plan)
  return []
}

/** Rollback (deploy.md §3) — also used to re-apply env / resources on the active release. */
export async function requestRollback(domain: string, releaseIdRaw: string, reason: 'rollback' | 'apply' = 'rollback') {
  const runtime = await siteRuntime(domain)
  const site = await getSite(domain)
  if (isSitePendingDelete(site) || isSiteSuspended(site)) {
    throw createError({ statusCode: 409, statusMessage: 'Site is suspended or pending delete' })
  }
  const release = String(releaseIdRaw || '').trim()
  if (!RELEASE_ID_RE.test(release)) throw createError({ statusCode: 400, statusMessage: 'Invalid release id' })
  const state = await readRuntimeState(domain, runtime)
  const rec = state.releases.find((r) => r.id === release)
  if (!rec || (rec.status !== 'previous' && rec.status !== 'active')) {
    throw createError({ statusCode: 404, statusMessage: 'Release not found or not available for rollback' })
  }
  if (rec.status === 'active' && reason === 'rollback') {
    throw createError({ statusCode: 409, statusMessage: 'This release is already active' })
  }
  if (!existsSync(planPath(domain, release))) {
    throw createError({ statusCode: 410, statusMessage: 'Plan of this release was removed' })
  }
  if (await siteOpRunning(domain)) {
    throw createError({ statusCode: 409, statusMessage: 'Another operation is running for this site' })
  }
  const limitErrors = await refreshPlanLimits(domain, release)
  if (limitErrors.length) {
    throw createError({ statusCode: 400, statusMessage: limitErrors.map((e) => e.message).join('; ') })
  }
  markInProcessOp(domain, true)
  const logPath = beginRuntimeOp(domain, 'rollback', reason === 'apply' ? 'Applying env…' : `Rolling back to ${release}…`)
  void (async () => {
    try {
      const code = await runScriptToLog('site-rollback.sh', [domain, release], logPath)
      if (code !== 0) await markStillRunningAsError(domain, 'rollback', 'Rollback failed — see log')
    } finally {
      markInProcessOp(domain, false)
      void runPendingIfAny(domain)
    }
  })()
  return { accepted: true as const, op: 'rollback' as const, release }
}

/** Re-create the active release with current env groups / limits (no rebuild). */
export async function applyActiveRelease(domain: string) {
  const runtime = await siteRuntime(domain)
  const state = await readRuntimeState(domain, runtime)
  if (!state.activeRelease) {
    throw createError({ statusCode: 409, statusMessage: 'Nothing deployed yet — click Deploy' })
  }
  return requestRollback(domain, state.activeRelease, 'apply')
}

// ——— change runtime (decision-log: "Đổi runtime") ———

export type RuntimeSwitchResult = DeployRequestResult & { runtime: RuntimeId }

/**
 * Change the runtime of a site = remove the old runtime, deploy the new one. No rollback to the
 * old runtime. Order: fetch the code into a staging checkout and check the new configuration there
 * (nothing of the running site is touched if that fails), then site-runtime-switch.sh removes the
 * old containers / images / releases and replaces apps/<domain>/ with the checkout, then a normal
 * deploy runs in the same op. Needs a GitHub repository (the code is downloaded again).
 */
export async function requestRuntimeSwitch(
  domain: string,
  req: { runtime: unknown; tag?: unknown }
): Promise<RuntimeSwitchResult> {
  const site = await getSite(domain)
  if (isSitePendingDelete(site) || isSiteSuspended(site)) {
    throw createError({ statusCode: 409, statusMessage: 'Site is suspended or pending delete' })
  }
  if (!site.githubUrl) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Changing runtime downloads the code again from GitHub — set a repository first (Deploy → Repository URL)'
    })
  }
  const current = await siteRuntime(domain)
  const info = getRuntimeInfo(typeof req.runtime === 'string' ? req.runtime : '')
  if (!info || !info.available) {
    throw createError({ statusCode: 400, statusMessage: 'Choose an available runtime (see Help → Choose a runtime)' })
  }
  if (info.id === current) throw createError({ statusCode: 409, statusMessage: `This site already uses ${info.label}` })
  const { tag } = validateDeployRequest({ tag: req.tag })
  if (info.id === 'image' && !tag) {
    throw createError({ statusCode: 400, statusMessage: 'The image runtime needs an image tag' })
  }
  if (await siteOpRunning(domain)) {
    throw createError({ statusCode: 409, statusMessage: 'Another operation is running for this site' })
  }
  if (await readPendingDeploy(domain)) {
    throw createError({ statusCode: 409, statusMessage: 'A deploy is queued for this site — wait until it has run' })
  }
  markInProcessOp(domain, true)
  const logPath = beginRuntimeOp(domain, 'deploy', `Changing runtime to ${info.label}…`)
  void runRuntimeSwitch(domain, current, info.id, tag, logPath)
  return { accepted: true, queued: false, op: 'deploy', runtime: info.id }
}

function isDirectory(path: string): boolean {
  try {
    const st = lstatSync(path)
    return st.isDirectory() && !st.isSymbolicLink()
  } catch {
    return false
  }
}

async function runRuntimeSwitch(
  domain: string,
  from: RuntimeId,
  to: RuntimeId,
  tag: string | null,
  logPath: string
): Promise<void> {
  const stage = join(siteRuntimeSubdir(domain), 'switch-src')
  let handedOver = false
  try {
    const site = await getSite(domain)
    appendSiteOpLog(domain, 'deploy', `change runtime of ${domain}: ${from} → ${to}`)
    await rm(stage, { recursive: true, force: true })

    // 1 — fresh code into the staging checkout. The running site is not touched yet.
    writeSiteOpStatus(domain, 'deploy', 'running', 'Fetching code…')
    try {
      const { record, created } = await ensureDeployKey(domain)
      if (created) {
        appendSiteOpLog(domain, 'deploy', `Created a deploy key (${record.fingerprint}) — for a private repository add it on GitHub: site → Integrations → Deploy key`)
      }
    } catch (e: unknown) {
      appendSiteOpLog(domain, 'deploy', `Deploy key not available (${e instanceof Error ? e.message : 'error'}) — public repositories still work`)
    }
    const env: Record<string, string> = { DPANEL_GIT_DIR: stage }
    if (site.branch) env.DPANEL_GIT_BRANCH = site.branch
    if ((await runScriptToLog('site-git-sync.sh', [domain, ''], logPath, env)) !== 0) {
      await failDeploy(domain, from, 'git fetch / checkout failed — nothing was changed, the site keeps running')
      return
    }
    const commit = await gitHead(stage)

    // 2 — check the new configuration on the staging checkout.
    writeSiteOpStatus(domain, 'deploy', 'running', 'Checking configuration…')
    const state = await readRuntimeState(domain, from)
    const resources = await readSiteResources(domain)
    const now = new Date()
    const input: PlanInput = {
      domain,
      slug: fileSlug(domain),
      nameSlug: state.nameSlug,
      stackRoot: stackRoot(),
      appDir: stage,
      release: releaseId(now, to === 'image' ? tag : commit),
      commit,
      tag,
      ceiling: { memoryMb: resources.memoryMb, cpuLimit: resources.cpuLimit },
      now
    }
    const unchanged = ' — nothing was changed, the site keeps running'
    const result = buildPlan(domain, to, input)
    if (!result.ok) {
      await failDeploy(domain, from, result.message + unchanged, result.errors)
      return
    }
    if (to === 'php' && !isDirectory(join(stage, 'public'))) {
      const msg = 'The PHP runtime serves public/ — the repository has no public/ folder'
      await failDeploy(domain, from, msg + unchanged, [{ path: 'public/', message: msg }])
      return
    }
    const dotenv = snapshotRepoDotenv(stage, result.plan)
    if ('error' in dotenv) {
      await failDeploy(domain, from, dotenv.error + unchanged, [{ path: '.env', message: dotenv.error }])
      return
    }
    appendSiteOpLog(domain, 'deploy', `Configuration for ${to} is valid${commit ? ` (commit ${commit.slice(0, 7)})` : ''} — removing the old runtime`)

    // 3 — remove the old runtime, move the checkout into apps/<domain>/, record the new runtime.
    writeSiteOpStatus(domain, 'deploy', 'running', 'Removing the old runtime…')
    if ((await runScriptToLog('site-runtime-switch.sh', [domain, to], logPath)) !== 0) {
      await failDeploy(domain, from, 'Removing the old runtime failed — see log. The site may be offline: fix the cause, then Deploy')
      return
    }

    // 4 — normal deploy of the same commit, in the same op / log.
    handedOver = true
    await runDeploy(domain, { ref: commit, tag, source: 'panel' }, { continueLog: logPath })
  } catch (e: unknown) {
    await failDeploy(domain, from, e instanceof Error ? e.message : 'Changing runtime failed')
  } finally {
    await rm(stage, { recursive: true, force: true }).catch(() => {})
    if (!handedOver) {
      markInProcessOp(domain, false)
      void runPendingIfAny(domain)
    }
  }
}

/** Panel start: run requests that were queued when the panel restarted (server/plugins). */
export async function resumePendingDeploys(): Promise<void> {
  let sites
  try {
    sites = await readSitesRegistry()
  } catch {
    return
  }
  for (const s of sites) {
    if (!s.domain) continue
    if (await readPendingDeploy(s.domain).catch(() => null)) await runPendingIfAny(s.domain)
  }
}
