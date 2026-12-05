import { readFile, rm, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { readRegistryJson, writeRegistryAtomic } from '../cache-store'
import { domainSlug, stackRoot } from '../stack'
import { nameSlugFor } from './names'
import type {
  PendingDeploy,
  Plan,
  ReleaseRecord,
  RuntimeId,
  RuntimeSettings,
  RuntimeState
} from './types'

/**
 * data/panel/site-runtime/<slug>.json (+ <slug>/plans, settings.json, pending.json).
 * The main state file is written by the panel only before a deploy script starts; while
 * site-deploy.sh runs it owns the file (infra/scripts/_runtime.sh). Settings and pending
 * requests live in separate files so they can be written at any time.
 */

export const KEEP_PREVIOUS_RELEASES = 3

export function runtimeDir(): string {
  return join(stackRoot(), 'data', 'panel', 'site-runtime')
}

export function statePath(domain: string): string {
  return join(runtimeDir(), `${domainSlug(domain)}.json`)
}

export function siteRuntimeSubdir(domain: string): string {
  return join(runtimeDir(), domainSlug(domain))
}

export function planRelPath(release: string): string {
  return `plans/${release}.json`
}

export function planPath(domain: string, release: string): string {
  return join(siteRuntimeSubdir(domain), planRelPath(release))
}

function settingsPath(domain: string): string {
  return join(siteRuntimeSubdir(domain), 'settings.json')
}

function pendingPath(domain: string): string {
  return join(siteRuntimeSubdir(domain), 'pending.json')
}

export function emptyState(domain: string, runtime: RuntimeId): RuntimeState {
  return {
    version: 1,
    runtime,
    nameSlug: nameSlugFor(domain),
    activeRelease: null,
    activeColor: null,
    activeUpstream: null,
    activeStaticRoot: null,
    activeStaticSpa: false,
    releases: [],
    lastErrors: [],
    updatedAt: new Date().toISOString()
  }
}

export function stateExists(domain: string): boolean {
  return existsSync(statePath(domain))
}

export async function readRuntimeState(domain: string, runtime: RuntimeId): Promise<RuntimeState> {
  const raw = await readRegistryJson<Partial<RuntimeState>>(statePath(domain))
  const base = emptyState(domain, runtime)
  if (!raw || typeof raw !== 'object') return base
  return {
    ...base,
    ...raw,
    nameSlug: typeof raw.nameSlug === 'string' && raw.nameSlug ? raw.nameSlug : base.nameSlug,
    releases: Array.isArray(raw.releases) ? raw.releases : [],
    lastErrors: Array.isArray(raw.lastErrors) ? raw.lastErrors : []
  }
}

export async function writeRuntimeState(domain: string, state: RuntimeState): Promise<void> {
  await writeRegistryAtomic(statePath(domain), { ...state, updatedAt: new Date().toISOString() })
}

export async function writePlan(plan: Plan): Promise<string> {
  const path = planPath(plan.domain, plan.release)
  await mkdir(join(siteRuntimeSubdir(plan.domain), 'plans'), { recursive: true })
  await writeRegistryAtomic(path, plan)
  return path
}

export async function readPlan(domain: string, release: string): Promise<Plan | null> {
  return readRegistryJson<Plan>(planPath(domain, release))
}

/**
 * Releases to keep after `activeId` became active: active + up to 3 previous (newest first).
 * Pure — unit tested. Returns [kept, dropped].
 */
export function pruneReleases(releases: ReleaseRecord[], keepPrevious = KEEP_PREVIOUS_RELEASES): [ReleaseRecord[], ReleaseRecord[]] {
  const sorted = [...releases].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const kept: ReleaseRecord[] = []
  const dropped: ReleaseRecord[] = []
  let previous = 0
  for (const r of sorted) {
    if (r.status === 'active' || r.status === 'building' || r.status === 'starting') kept.push(r)
    else if (r.status === 'previous' && previous < keepPrevious) {
      previous += 1
      kept.push(r)
    } else dropped.push(r)
  }
  return [kept, dropped]
}

// ——— settings.json ———

export function defaultSettings(): RuntimeSettings {
  return { allowInternalApi: false, databaseAccess: false, webhook: null, registry: null, deployKey: null }
}

export async function readRuntimeSettings(domain: string): Promise<RuntimeSettings> {
  const raw = await readRegistryJson<Partial<RuntimeSettings>>(settingsPath(domain))
  return { ...defaultSettings(), ...(raw && typeof raw === 'object' ? raw : {}) }
}

export async function writeRuntimeSettings(domain: string, settings: RuntimeSettings): Promise<void> {
  await writeRegistryAtomic(settingsPath(domain), settings)
}

// ——— pending.json (one queued deploy) ———

export async function readPendingDeploy(domain: string): Promise<PendingDeploy | null> {
  return readRegistryJson<PendingDeploy>(pendingPath(domain))
}

export async function writePendingDeploy(domain: string, pending: PendingDeploy): Promise<void> {
  await writeRegistryAtomic(pendingPath(domain), pending)
}

export async function clearPendingDeploy(domain: string): Promise<void> {
  await rm(pendingPath(domain), { force: true })
}

/** Read the raw state file without defaults (null when missing) — used for legacy checks. */
export async function readStateFileRaw(domain: string): Promise<string | null> {
  try {
    return await readFile(statePath(domain), 'utf8')
  } catch {
    return null
  }
}
