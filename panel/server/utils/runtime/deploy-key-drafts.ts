import { join } from 'node:path'
import { readRegistryJson, writeRegistryAtomic } from '../cache-store'
import { stackRoot } from '../stack'
import { githubOwnerRepo } from '../../../utils/githubRepo'
import { createDeployKey, newDeployKeyRecord, saveDeployKey } from './deploy-key'
import type { DeployKeyRecord } from './types'

/**
 * Deploy keys shown on Create website before the site exists (deploy.md §1), one per repository:
 * data/panel/deploy-key-drafts.json, private key encrypted. Creating the site moves the key into
 * the site's settings.json, so a second site on the same repository gets its own key.
 * Unused drafts are dropped after 7 days.
 */
type Drafts = Record<string, DeployKeyRecord>

const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000

function draftsPath(): string {
  return join(stackRoot(), 'data', 'panel', 'deploy-key-drafts.json')
}

export function draftRepoId(githubUrl: string): string {
  const or = githubOwnerRepo(githubUrl)
  if (!or) throw createError({ statusCode: 400, statusMessage: 'Repository URL must be https://github.com/owner/repo' })
  return `${or.owner}/${or.repo}`.toLowerCase()
}

/** Drafts younger than the TTL. Pure — unit tested. */
export function liveDrafts(drafts: Drafts, now: number): Drafts {
  return Object.fromEntries(
    Object.entries(drafts).filter(([, d]) => d?.publicKey && d.privateKey && now - Date.parse(d.createdAt) < DRAFT_TTL_MS)
  )
}

async function readDrafts(): Promise<Drafts> {
  const raw = await readRegistryJson<Drafts>(draftsPath())
  return raw && typeof raw === 'object' ? liveDrafts(raw, Date.now()) : {}
}

// Read-modify-write of the drafts file, one at a time.
let queue: Promise<unknown> = Promise.resolve()
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn)
  queue = run.catch(() => undefined)
  return run
}

export async function readDraftDeployKey(githubUrl: string): Promise<DeployKeyRecord | null> {
  return (await readDrafts())[draftRepoId(githubUrl)] ?? null
}

/** The repository's draft key; the same one is returned until a site takes it. */
export function ensureDraftDeployKey(githubUrl: string): Promise<DeployKeyRecord> {
  const id = draftRepoId(githubUrl)
  return exclusive(async () => {
    const drafts = await readDrafts()
    const existing = drafts[id]
    if (existing) return existing
    const record = await newDeployKeyRecord(id)
    await writeRegistryAtomic(draftsPath(), { ...drafts, [id]: record })
    return record
  })
}

/** Give a new site the key already shown for its repository, or a new key when there is none. */
export function takeDeployKeyForSite(domain: string, githubUrl: string): Promise<DeployKeyRecord> {
  const id = draftRepoId(githubUrl)
  return exclusive(async () => {
    const drafts = await readDrafts()
    const draft = drafts[id]
    if (!draft) return createDeployKey(domain)
    await saveDeployKey(domain, draft)
    delete drafts[id]
    await writeRegistryAtomic(draftsPath(), drafts)
    return draft
  })
}
