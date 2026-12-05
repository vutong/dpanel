import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

/** GitHub webhook helpers (deploy.md §4). Pure — unit tested. */

export const HOOK_ID_RE = /^[A-Za-z0-9_-]{24,64}$/
export const IMAGE_TAG_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/
export const GIT_REF_RE = /^[0-9a-f]{7,40}$/

export function generateHookId(): string {
  return randomBytes(18).toString('base64url')
}

export function generateWebhookSecret(): string {
  return randomBytes(32).toString('hex')
}

/** Verify X-Hub-Signature-256 ("sha256=<hex>") in constant time. */
export function verifyGithubSignature(rawBody: Buffer | string, secret: string, header: string | undefined): boolean {
  if (!header || !secret) return false
  const m = /^sha256=([0-9a-f]{64})$/.exec(header.trim())
  if (!m) return false
  const expected = createHmac('sha256', secret).update(rawBody).digest()
  const given = Buffer.from(m[1]!, 'hex')
  return given.length === expected.length && timingSafeEqual(given, expected)
}

export type PushInfo = { branch: string; after: string; defaultBranch: string | null } | null

/** Extract branch + head commit from a push payload; null for tag pushes / deletes / odd payloads. */
export function parsePushPayload(body: unknown): PushInfo {
  if (typeof body !== 'object' || body === null) return null
  const b = body as { ref?: unknown; after?: unknown; deleted?: unknown; repository?: { default_branch?: unknown } }
  if (b.deleted === true) return null
  if (typeof b.ref !== 'string' || !b.ref.startsWith('refs/heads/')) return null
  if (typeof b.after !== 'string' || !/^[0-9a-f]{40}$/.test(b.after)) return null
  const def = b.repository?.default_branch
  return { branch: b.ref.slice('refs/heads/'.length), after: b.after, defaultBranch: typeof def === 'string' && def ? def : null }
}
