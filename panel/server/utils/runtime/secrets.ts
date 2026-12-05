import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

/**
 * AES-256-GCM secret box (isolation.md §4). Same format is read by
 * infra/scripts/lib/site-secrets.mjs — keep both in sync.
 *
 * Envelope (JSON, one line): {"v":1,"iv":"<b64 12B>","tag":"<b64 16B>","data":"<b64>"}
 * Key: DPANEL_SECRETS_KEY = base64 of 32 random bytes (in /opt/stack/.env).
 */
export type SecretEnvelope = { v: 1; iv: string; tag: string; data: string }

export class SecretsKeyError extends Error {}

export function parseSecretsKey(raw: string | undefined | null): Buffer {
  const value = (raw || '').trim()
  if (!value) throw new SecretsKeyError('DPANEL_SECRETS_KEY is not set — run: sudo dpanel update')
  const key = Buffer.from(value, 'base64')
  if (key.length !== 32) throw new SecretsKeyError('DPANEL_SECRETS_KEY must be 32 bytes (base64)')
  return key
}

export function encryptString(plain: string, key: Buffer): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const env: SecretEnvelope = {
    v: 1,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64')
  }
  return JSON.stringify(env)
}

export function decryptString(envelope: string, key: Buffer): string {
  const parsed = JSON.parse(envelope) as Partial<SecretEnvelope>
  if (parsed.v !== 1 || !parsed.iv || !parsed.tag || typeof parsed.data !== 'string') {
    throw new Error('Unknown secret format')
  }
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parsed.iv, 'base64'))
  decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(parsed.data, 'base64')), decipher.final()]).toString('utf8')
}

export function secretsKeyFromEnv(): Buffer {
  return parseSecretsKey(process.env.DPANEL_SECRETS_KEY)
}

export function generateSecretsKey(): string {
  return randomBytes(32).toString('base64')
}
