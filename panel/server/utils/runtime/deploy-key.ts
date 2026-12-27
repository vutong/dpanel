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
import { githubDeployKeyAddUrl } from '../../../utils/githubRepo'

const execFileAsync = promisify(execFile)

/**
 * Per-site read-only SSH deploy key (deploy.md §1). dpanel makes the key pair; the admin adds the
 * public key to GitHub → repository → Settings → Deploy keys. The private key is stored encrypted in
 * settings.json and only decrypted into a 0600 temp file for one git run: site-git-sync.sh
 * (site-secrets.mjs deploy-key), or repo-probe.ts on Create website, where the key exists before the
 * site (deploy-key-drafts.ts). No GitHub token is ever asked for or stored.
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

export const KEY_TMP_PREFIX = 'dpanel-key-'
const STALE_TMP_MS = 10 * 60 * 1000

/** Temp dirs left by a panel that was killed while a key was in use (normal runs delete their own). */
async function removeStaleKeyDirs(): Promise<void> {
  const base = tmpdir()
  const names = await readdir(base).catch(() => [] as string[])
  const now = Date.now()
  await Promise.all(
    names
      .filter((n) => n.startsWith(KEY_TMP_PREFIX))
      .map(async (n) => {
        const full = join(base, n)
        const st = await stat(full).catch(() => null)
        if (st?.isDirectory() && now - st.mtimeMs > STALE_TMP_MS) await rm(full, { recursive: true, force: true })
      })
  )
}

async function generateKeyPair(label: string): Promise<{ publicKey: string; privateKey: string }> {
  await removeStaleKeyDirs()
  const dir = await mkdtemp(join(tmpdir(), KEY_TMP_PREFIX))
  try {
    const file = join(dir, 'id')
    try {
      await execFileAsync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', `dpanel ${label}`, '-f', file], {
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

/** New key pair, private half encrypted. `label` is the key comment (domain or owner/repo). */
export async function newDeployKeyRecord(label: string): Promise<DeployKeyRecord> {
  const key = secretsKeyFromEnv()
  const pair = await generateKeyPair(label)
  return {
    publicKey: pair.publicKey,
    privateKey: encryptString(pair.privateKey, key),
    fingerprint: sshFingerprint(pair.publicKey),
    createdAt: new Date().toISOString()
  }
}

export async function saveDeployKey(domain: string, record: DeployKeyRecord): Promise<void> {
  // Never write a key for a site that was deleted meanwhile (would be an orphan secret).
  await getSite(domain)
  const settings = await readRuntimeSettings(domain)
  settings.deployKey = record
  await writeRuntimeSettings(domain, settings)
}

/** Make (or replace) the site's deploy key. The old key stops working once removed from GitHub. */
export async function createDeployKey(domain: string): Promise<DeployKeyRecord> {
  const record = await newDeployKeyRecord(domain)
  await saveDeployKey(domain, record)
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
