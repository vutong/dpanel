import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { getSite } from '../sites'
import { readRuntimeSettings, writeRuntimeSettings } from './state'
import { encryptString, secretsKeyFromEnv } from './secrets'
import type { DeployKeyRecord } from './types'
import { githubDeployKeyAddUrl, githubOwnerRepo } from '../../../utils/githubRepo'

const execFileAsync = promisify(execFile)

/**
 * Per-site read-only SSH deploy key (deploy.md §1). dpanel makes the key pair; the admin adds the
 * public key to GitHub → repository → Settings → Deploy keys. The private key is stored encrypted in
 * settings.json and only decrypted by site-git-sync.sh (site-secrets.mjs deploy-key) into a 0600
 * temp file for one git run. No GitHub token is ever asked for or stored.
 */

export const PUBLIC_KEY_RE = /^ssh-ed25519 [A-Za-z0-9+/]+={0,2}( .*)?$/

/** OpenSSH style fingerprint: "SHA256:" + base64 (no padding) of the key blob hash. */
export function sshFingerprint(publicKey: string): string {
  const blob = publicKey.trim().split(/\s+/)[1] || ''
  const hash = createHash('sha256').update(Buffer.from(blob, 'base64')).digest('base64')
  return `SHA256:${hash.replace(/=+$/, '')}`
}

/** Page where the admin pastes the public key (GitHub → repo → Settings → Deploy keys → Add). */
export const deployKeyAddUrl = githubDeployKeyAddUrl

const TMP_PREFIX = 'dpanel-key-'
const STALE_TMP_MS = 10 * 60 * 1000

/** Temp dirs left by a panel that was killed while ssh-keygen ran (normal runs delete their own). */
async function removeStaleKeyDirs(): Promise<void> {
  const base = tmpdir()
  const names = await readdir(base).catch(() => [] as string[])
  const now = Date.now()
  await Promise.all(
    names
      .filter((n) => n.startsWith(TMP_PREFIX))
      .map(async (n) => {
        const full = join(base, n)
        const st = await stat(full).catch(() => null)
        if (st?.isDirectory() && now - st.mtimeMs > STALE_TMP_MS) await rm(full, { recursive: true, force: true })
      })
  )
}

async function generateKeyPair(domain: string): Promise<{ publicKey: string; privateKey: string }> {
  await removeStaleKeyDirs()
  const dir = await mkdtemp(join(tmpdir(), TMP_PREFIX))
  try {
    const file = join(dir, 'id')
    try {
      await execFileAsync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', `dpanel ${domain}`, '-f', file], {
        timeout: 20_000
      })
    } catch {
      throw createError({
        statusCode: 500,
        statusMessage: 'ssh-keygen failed — rebuild the panel image (sudo dpanel update) so it includes openssh'
      })
    }
    const [privateKey, publicKey] = await Promise.all([readFile(file, 'utf8'), readFile(`${file}.pub`, 'utf8')])
    if (!PUBLIC_KEY_RE.test(publicKey.trim())) {
      throw createError({ statusCode: 500, statusMessage: 'ssh-keygen wrote an unexpected public key' })
    }
    return { publicKey: publicKey.trim(), privateKey }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** Make (or replace) the site's deploy key. The old key stops working once removed from GitHub. */
export async function createDeployKey(domain: string): Promise<DeployKeyRecord> {
  const key = secretsKeyFromEnv()
  const pair = await generateKeyPair(domain)
  // Never write a key for a site that was deleted meanwhile (would be an orphan secret).
  await getSite(domain)
  const record: DeployKeyRecord = {
    publicKey: pair.publicKey,
    privateKey: encryptString(pair.privateKey, key),
    fingerprint: sshFingerprint(pair.publicKey),
    createdAt: new Date().toISOString()
  }
  const settings = await readRuntimeSettings(domain)
  settings.deployKey = record
  await writeRuntimeSettings(domain, settings)
  return record
}

/** Existing deploy key, or a new one when the site has none (sites made before deploy keys). */
export async function ensureDeployKey(domain: string): Promise<{ record: DeployKeyRecord; created: boolean }> {
  const settings = await readRuntimeSettings(domain)
  if (settings.deployKey?.publicKey && settings.deployKey.privateKey) return { record: settings.deployKey, created: false }
  return { record: await createDeployKey(domain), created: true }
}

export function publicDeployKeyView(record: DeployKeyRecord): { publicKey: string; fingerprint: string; createdAt: string } {
  return { publicKey: record.publicKey, fingerprint: record.fingerprint, createdAt: record.createdAt }
}

export type RepoVisibility = 'public' | 'private-or-missing' | 'unknown'

/**
 * Anonymous GitHub API check (no token): 200 = public repo, 404 = private or missing.
 * Rate limits / network errors give 'unknown' (callers then treat the repo as needing the key).
 */
export async function githubRepoVisibility(githubUrl: string): Promise<RepoVisibility> {
  const or = githubOwnerRepo(githubUrl)
  if (!or) return 'unknown'
  try {
    const res = await fetch(`https://api.github.com/repos/${encodeURIComponent(or.owner)}/${encodeURIComponent(or.repo)}`, {
      headers: { 'User-Agent': 'dpanel', Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      signal: AbortSignal.timeout(10_000)
    })
    if (res.status === 200) return 'public'
    if (res.status === 404) return 'private-or-missing'
    return 'unknown'
  } catch {
    return 'unknown'
  }
}
