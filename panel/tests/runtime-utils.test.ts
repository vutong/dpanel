import { describe, expect, it } from 'vitest'
import { createHmac } from 'node:crypto'
import {
  CONTAINER_NAME_MAX,
  NAME_SLUG_MAX,
  RELEASE_ID_RE,
  composeProjectName,
  containerName,
  dbNetwork,
  fileSlug,
  imageRepo,
  localImageRef,
  nameSlugFor,
  otherColor,
  phpContainerName,
  releaseId,
  releaseNetwork
} from '../server/utils/runtime/names'
import { validateCronSchedule } from '../server/utils/runtime/cron'
import { splitResources } from '../server/utils/runtime/resources'
import {
  decryptString,
  encryptString,
  generateSecretsKey,
  parseSecretsKey,
  SecretsKeyError
} from '../server/utils/runtime/secrets'
import {
  HOOK_ID_RE,
  generateHookId,
  generateWebhookSecret,
  parsePushPayload,
  verifyGithubSignature
} from '../server/utils/runtime/webhook'
import { parseEnvText, validateEnvVars } from '../server/utils/runtime/env-format'
import { detectRuntime, firstExposePort, type DetectInput } from '../server/utils/runtime/detect'
import { pruneReleases } from '../server/utils/runtime/state'
import type { ReleaseRecord } from '../server/utils/runtime/types'
import { permissionSatisfies, sanitizeKeys } from '../server/utils/api-keys'
import { manifestHelpAnchor } from '../utils/manifestHelpAnchor'
import { githubDeployKeyAddUrl, githubOwnerRepo } from '../utils/githubRepo'
import { PUBLIC_KEY_RE, sshFingerprint } from '../server/utils/runtime/deploy-key'
import { liveDrafts } from '../server/utils/runtime/deploy-key-drafts'
import { parseLsTree, probeToDetectInput } from '../server/utils/runtime/repo-probe'

describe('repo probe', () => {
  const b64 = (s: string) => Buffer.from(s).toString('base64')
  const sha = 'a'.repeat(40)

  it('reads git ls-tree output', () => {
    expect(parseLsTree(`100644 blob ${sha}\tpackage.json\n040000 tree ${sha}\tpublic\n`)).toEqual(['package.json', 'dir:public'])
    expect(parseLsTree('')).toEqual([])
  })

  it('detects the runtime from a probe answer', () => {
    const nuxt = probeToDetectInput({
      access: 'key',
      tree: b64(`100644 blob ${sha}\tpackage.json\n`),
      public: '',
      files: { 'package.json': b64('{"dependencies":{"nuxt":"^3"}}') }
    })
    expect(detectRuntime(nuxt.input)).toMatchObject({ runtime: 'node', reason: 'nuxt' })
    const php = probeToDetectInput({
      access: 'public',
      tree: b64(`040000 tree ${sha}\tpublic\n`),
      public: b64(`100644 blob ${sha}\tpublic/index.php\n`),
      files: {}
    })
    expect(detectRuntime(php.input)).toMatchObject({ runtime: 'php' })
  })

  it('drops deploy key drafts after 7 days', () => {
    const now = Date.parse('2026-01-10T00:00:00Z')
    const draft = (createdAt: string) => ({ publicKey: 'p', privateKey: 'k', fingerprint: 'f', createdAt })
    const live = liveDrafts({ 'a/new': draft('2026-01-09T00:00:00Z'), 'a/old': draft('2026-01-01T00:00:00Z') }, now)
    expect(Object.keys(live)).toEqual(['a/new'])
  })
})

describe('names', () => {
  it('builds names from the slug', () => {
    expect(fileSlug('shop.example.com')).toBe('shop-example-com')
    expect(nameSlugFor('shop.example.com')).toBe('shop-example-com')
    expect(composeProjectName('s')).toBe('dpsite-s')
    expect(containerName('s', 'web', 'blue')).toBe('dpsite-s-web-blue')
    expect(phpContainerName('s')).toBe('dpsite-s-php')
    expect(imageRepo('s', 'web')).toBe('dpsite/s-web')
    expect(localImageRef('s', 'web', '20260101-000000-abc')).toBe('dpsite/s-web:20260101-000000-abc')
    expect(releaseNetwork('s', 'green')).toBe('dpsite-s-green')
    expect(dbNetwork('s')).toBe('dpsite-s-db')
  })

  it('shortens long domains with a stable hash and keeps container names ≤ 63 chars', () => {
    const domain = 'a-very-long-subdomain-name.customer-shop.example.com'
    const slug = nameSlugFor(domain)
    expect(slug.length).toBeLessThanOrEqual(NAME_SLUG_MAX)
    expect(nameSlugFor(domain)).toBe(slug)
    expect(nameSlugFor('other-very-long-subdomain.customer-shop.example.com')).not.toBe(slug)
    const longest = containerName(slug, 'a'.repeat(31), 'green')
    expect(longest.length).toBeLessThanOrEqual(CONTAINER_NAME_MAX)
  })

  it('alternates colors', () => {
    expect(otherColor('blue')).toBe('green')
    expect(otherColor('green')).toBe('blue')
    expect(otherColor(null)).toBe('blue')
  })

  it('makes release ids', () => {
    const id = releaseId(new Date(Date.UTC(2026, 0, 2, 3, 4, 5)), 'ABCDEF1234')
    expect(id).toBe('20260102-030405-abcdef1')
    expect(RELEASE_ID_RE.test(id)).toBe(true)
    expect(releaseId(new Date(0), null)).toMatch(/-manual$/)
    expect(RELEASE_ID_RE.test(releaseId(new Date(0), 'v1.2.3'))).toBe(true)
  })
})

describe('cron schedule', () => {
  it('accepts numeric 5-field schedules', () => {
    for (const s of ['* * * * *', '*/5 * * * *', '0 3 * * 1-5', '0,30 8-18/2 1 1,6 0', '0 0 * * 7']) {
      expect(validateCronSchedule(s)).toBeNull()
    }
  })

  it('rejects names, macros, wrong field count and out-of-range values', () => {
    for (const s of ['', '@daily', '* * * *', '* * * * * *', '60 * * * *', '* 24 * * *', '* * 0 * *', '* * * 13 *', '5-1 * * * *', '5/2 * * * *', 'MON * * * *']) {
      expect(validateCronSchedule(s)).not.toBeNull()
    }
  })
})

describe('resource split', () => {
  it('keeps declared values and shares the rest', () => {
    const r = splitResources(
      [
        { name: 'web', memoryMb: 512, cpus: null },
        { name: 'worker', memoryMb: null, cpus: null },
        { name: 'cron', memoryMb: null, cpus: null }
      ],
      { memoryMb: 1024, cpuLimit: 1 }
    )
    expect(r.errors).toEqual([])
    expect(r.limits.web).toEqual({ memoryMb: 512, cpus: 0.33 })
    expect(r.limits.worker!.memoryMb).toBe(256)
  })

  it('gives no limit when the ceiling is 0', () => {
    const r = splitResources([{ name: 'a', memoryMb: null, cpus: 0.5 }], { memoryMb: 0, cpuLimit: 0 })
    expect(r.limits.a).toEqual({ memoryMb: null, cpus: 0.5 })
  })

  it('fails when declared values exceed the ceiling', () => {
    const r = splitResources([{ name: 'a', memoryMb: 2048, cpus: null }], { memoryMb: 1024, cpuLimit: 0 })
    expect(r.errors.length).toBe(1)
  })

  it('fails when nothing is left for undeclared services', () => {
    const r = splitResources(
      [
        { name: 'a', memoryMb: 1020, cpus: null },
        { name: 'b', memoryMb: null, cpus: null }
      ],
      { memoryMb: 1024, cpuLimit: 0 }
    )
    expect(r.errors.length).toBe(1)
  })
})

describe('secrets', () => {
  it('round-trips and uses a fresh IV each time', () => {
    const key = parseSecretsKey(generateSecretsKey())
    const a = encryptString('p@ss=$word', key)
    const b = encryptString('p@ss=$word', key)
    expect(a).not.toBe(b)
    expect(a).not.toContain('p@ss')
    expect(decryptString(a, key)).toBe('p@ss=$word')
  })

  it('fails with a wrong key or tampered data', () => {
    const key = parseSecretsKey(generateSecretsKey())
    const other = parseSecretsKey(generateSecretsKey())
    const env = encryptString('secret', key)
    expect(() => decryptString(env, other)).toThrow()
    const parsed = JSON.parse(env) as { data: string }
    const tampered = JSON.stringify({ ...JSON.parse(env), data: Buffer.from('xxxxxx').toString('base64') })
    expect(parsed.data).not.toBe('')
    expect(() => decryptString(tampered, key)).toThrow()
  })

  it('requires a 32-byte key', () => {
    expect(() => parseSecretsKey('')).toThrow(SecretsKeyError)
    expect(() => parseSecretsKey(Buffer.alloc(16).toString('base64'))).toThrow(SecretsKeyError)
  })
})

describe('webhook', () => {
  it('verifies X-Hub-Signature-256', () => {
    const secret = generateWebhookSecret()
    const body = JSON.stringify({ ref: 'refs/heads/main' })
    const sig = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
    expect(verifyGithubSignature(body, secret, sig)).toBe(true)
    expect(verifyGithubSignature(`${body} `, secret, sig)).toBe(false)
    expect(verifyGithubSignature(body, 'other', sig)).toBe(false)
    expect(verifyGithubSignature(body, secret, undefined)).toBe(false)
    expect(verifyGithubSignature(body, secret, 'sha1=abc')).toBe(false)
  })

  it('makes hook ids that match HOOK_ID_RE', () => {
    expect(HOOK_ID_RE.test(generateHookId())).toBe(true)
    expect(HOOK_ID_RE.test('../../etc/passwd')).toBe(false)
  })

  it('parses push payloads', () => {
    const after = 'a'.repeat(40)
    expect(parsePushPayload({ ref: 'refs/heads/main', after, repository: { default_branch: 'main' } })).toEqual({
      branch: 'main',
      after,
      defaultBranch: 'main'
    })
    expect(parsePushPayload({ ref: 'refs/tags/v1', after })).toBeNull()
    expect(parsePushPayload({ ref: 'refs/heads/main', after, deleted: true })).toBeNull()
    expect(parsePushPayload({ ref: 'refs/heads/main', after: 'nothex' })).toBeNull()
    expect(parsePushPayload(null)).toBeNull()
  })
})

describe('env format', () => {
  it('parses KEY=value lines', () => {
    const r = parseEnvText('# comment\nexport A=1\nB="two words"\nC=\'x=y\'\n\nD=')
    expect(r).toEqual({ ok: true, vars: { A: '1', B: 'two words', C: 'x=y', D: '' } })
  })

  it('rejects bad names, duplicates and missing =', () => {
    const r = parseEnvText('lower=1\nA=1\nA=2\nNOEQ')
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.errors.map((e) => e.line)).toEqual([1, 3, 4])
  })

  it('validates API objects', () => {
    expect(validateEnvVars({ A: 'x' }).ok).toBe(true)
    expect(validateEnvVars({ A: 1 }).ok).toBe(false)
    expect(validateEnvVars({ 'bad-name': 'x' }).ok).toBe(false)
    expect(validateEnvVars(['A=1']).ok).toBe(false)
  })
})

describe('runtime detection', () => {
  const none: DetectInput = {
    hasManifest: false,
    manifestRuntime: null,
    dockerfile: null,
    packageJson: null,
    hasComposerJson: false,
    hasIndexPhp: false,
    hasPublicIndexPhp: false,
    hasIndexHtml: false
  }

  it('follows the priority order', () => {
    expect(detectRuntime({ ...none, hasManifest: true, manifestRuntime: 'compose', dockerfile: '' }).runtime).toBe('compose')
    expect(detectRuntime({ ...none, dockerfile: 'FROM node\nEXPOSE 8080' })).toEqual({
      runtime: 'docker',
      port: 8080,
      reason: 'dockerfile'
    })
    expect(detectRuntime({ ...none, packageJson: '{"dependencies":{"nuxt":"^3"}}' }).runtime).toBe('node')
    expect(detectRuntime({ ...none, packageJson: '{"dependencies":{"next":"15"}}' }).reason).toBe('next')
    expect(detectRuntime({ ...none, hasComposerJson: true }).runtime).toBe('php')
    expect(detectRuntime({ ...none, hasIndexHtml: true }).runtime).toBe('static')
    expect(detectRuntime(none)).toEqual({ runtime: null, port: null, reason: 'none' })
  })

  it('reads the first EXPOSE port', () => {
    expect(firstExposePort('FROM x\nEXPOSE 3000/tcp\nEXPOSE 4000')).toBe(3000)
    expect(firstExposePort('FROM x')).toBeNull()
  })
})

describe('release pruning', () => {
  const rel = (id: string, status: ReleaseRecord['status'], createdAt: string): ReleaseRecord => ({
    id,
    commit: null,
    tag: null,
    color: 'blue',
    status,
    createdAt,
    images: {},
    plan: `plans/${id}.json`
  })

  it('keeps active + 3 previous and drops failed / older ones', () => {
    const list = [
      rel('a', 'previous', '2026-01-01'),
      rel('b', 'previous', '2026-01-02'),
      rel('c', 'failed', '2026-01-03'),
      rel('d', 'previous', '2026-01-04'),
      rel('e', 'previous', '2026-01-05'),
      rel('f', 'active', '2026-01-06')
    ]
    const [kept, dropped] = pruneReleases(list)
    expect(kept.map((r) => r.id)).toEqual(['f', 'e', 'd', 'b'])
    expect(dropped.map((r) => r.id).sort()).toEqual(['a', 'c'])
  })
})

describe('api keys', () => {
  it('drops keys without a site or with an unknown permission', () => {
    const keys = sanitizeKeys({
      keys: [
        { id: '1', key: 'k1', secretHash: 'h', label: 'ok', permission: 'read', siteDomain: 'A.example.com' },
        { id: '2', key: 'k2', secretHash: 'h', label: 'no site', permission: 'read' },
        { id: '3', key: 'k3', secretHash: 'h', label: 'bad perm', permission: 'admin', siteDomain: 'a.example.com' },
        null
      ]
    })
    expect(keys.map((k) => k.id)).toEqual(['1'])
    expect(keys[0]!.siteDomain).toBe('a.example.com')
    expect(sanitizeKeys(null)).toEqual([])
  })

  it('applies the permission matrix', () => {
    expect(permissionSatisfies('read_write', 'read')).toBe(true)
    expect(permissionSatisfies('read', 'read_write')).toBe(false)
    expect(permissionSatisfies('deploy', 'read')).toBe(false)
    expect(permissionSatisfies('read_write', 'deploy')).toBe(false)
    expect(permissionSatisfies('deploy', 'deploy')).toBe(true)
  })
})

describe('manifest help anchors', () => {
  it('maps error paths to Help sections', () => {
    expect(manifestHelpAnchor('services.web.port')).toBe('services-port')
    expect(manifestHelpAnchor('services.web.build.dockerfile')).toBe('services-build')
    expect(manifestHelpAnchor('services.web.volumes.data')).toBe('services-volumes')
    expect(manifestHelpAnchor('services')).toBe('services')
    expect(manifestHelpAnchor('cron.0.schedule')).toBe('cron')
    expect(manifestHelpAnchor('')).toBe('structure')
  })
})

describe('deploy key helpers', () => {
  it('reads owner/repo only from https://github.com URLs', () => {
    expect(githubOwnerRepo('https://github.com/acme/shop')).toEqual({ owner: 'acme', repo: 'shop' })
    expect(githubOwnerRepo('https://github.com/acme/shop.git')).toEqual({ owner: 'acme', repo: 'shop' })
    expect(githubOwnerRepo('https://gitlab.com/acme/shop')).toBeNull()
    expect(githubOwnerRepo('')).toBeNull()
    expect(githubDeployKeyAddUrl('https://github.com/acme/shop')).toBe('https://github.com/acme/shop/settings/keys/new')
    expect(githubDeployKeyAddUrl(null)).toBeNull()
  })

  it('computes the OpenSSH SHA256 fingerprint of a public key', () => {
    // GitHub's published ed25519 host key and fingerprint.
    const key = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl dpanel test'
    expect(PUBLIC_KEY_RE.test(key)).toBe(true)
    expect(sshFingerprint(key)).toBe('SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU')
    expect(PUBLIC_KEY_RE.test('ssh-rsa AAAA')).toBe(false)
  })
})
