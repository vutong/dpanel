import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseScriptJson, runScript } from '../stack'
import { decryptString, secretsKeyFromEnv } from './secrets'
import { KEY_TMP_PREFIX } from './deploy-key'
import type { DetectInput } from './detect'
import type { DeployKeyRecord } from './types'

/**
 * Reads a GitHub repository before the site exists (Create website), through repo-probe.sh:
 * public repositories over HTTPS, private ones over SSH with the given deploy key.
 */
export type RepoAccess = 'public' | 'key' | 'denied' | 'unreachable' | 'no-branch' | 'empty' | 'failed'

export type RepoProbe = {
  access: RepoAccess
  /** base64 of `git ls-tree HEAD` / `git ls-tree HEAD public/` (detect mode only). */
  tree?: string
  public?: string
  /** File name → base64 content (detect mode only). */
  files?: Record<string, string>
}

export async function probeRepo(
  mode: 'access' | 'detect',
  githubUrl: string,
  branch: string,
  key: DeployKeyRecord | null
): Promise<RepoProbe> {
  const args = [mode, githubUrl, branch]
  if (!key) return parseScriptJson<RepoProbe>(await runScript('repo-probe.sh', args, 180_000))
  const pem = decryptString(key.privateKey, secretsKeyFromEnv())
  const dir = await mkdtemp(join(tmpdir(), KEY_TMP_PREFIX))
  try {
    const file = join(dir, 'id')
    await writeFile(file, pem.endsWith('\n') ? pem : `${pem}\n`, { mode: 0o600 })
    return parseScriptJson<RepoProbe>(
      await runScript('repo-probe.sh', args, 180_000, { DPANEL_DEPLOY_KEY_FILE: file })
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

function decode(b64: string | undefined): string {
  return Buffer.from(b64 || '', 'base64').toString('utf8')
}

/** `git ls-tree` output → names; folders get a "dir:" prefix. Pure — unit tested. */
export function parseLsTree(text: string): string[] {
  const out: string[] = []
  for (const line of text.split('\n')) {
    const m = /^\d+ (blob|tree|commit) [0-9a-f]+\t(.+)$/.exec(line)
    if (m) out.push(`${m[1] === 'blob' ? '' : 'dir:'}${m[2]}`)
  }
  return out
}

/** Probe answer → input of detectRuntime(). Pure — unit tested. */
export function probeToDetectInput(probe: RepoProbe): { input: DetectInput; root: string[] } {
  const root = parseLsTree(decode(probe.tree))
  const publicDir = parseLsTree(decode(probe.public))
  const has = (n: string) => root.includes(n)
  const file = (n: string) => (probe.files?.[n] !== undefined ? decode(probe.files[n]) : null)
  const manifest = file('dpanel.yml')
  return {
    root,
    input: {
      hasManifest: manifest !== null,
      manifestRuntime: manifest ? (/^runtime:\s*([a-z]+)\s*(?:#.*)?$/m.exec(manifest)?.[1] ?? null) : null,
      dockerfile: has('Dockerfile') ? (file('Dockerfile') ?? '') : null,
      packageJson: file('package.json'),
      hasComposerJson: has('composer.json'),
      hasIndexPhp: has('index.php') || has('wp-config.php') || has('wp-config-sample.php'),
      hasPublicIndexPhp: publicDir.includes('public/index.php'),
      hasIndexHtml: has('index.html')
    }
  }
}
