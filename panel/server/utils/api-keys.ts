import { randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import bcrypt from 'bcryptjs'
import { stackRoot } from './stack'

/**
 * API keys (isolation.md §3, D8): every key belongs to exactly one site. Keys without
 * siteDomain are ignored here and removed by `dpanel update` (infra/scripts/update.sh).
 */
export type ApiKeyPermission = 'read' | 'read_write' | 'deploy'

export const API_KEY_PERMISSIONS: readonly ApiKeyPermission[] = ['read', 'read_write', 'deploy']

export type ApiKeyRecord = {
  id: string
  key: string
  secretHash: string
  label: string
  permission: ApiKeyPermission
  siteDomain: string
  createdAt: string
  updatedAt: string
}

export type ApiKeyPublic = Omit<ApiKeyRecord, 'secretHash'>

type ApiKeysFile = { keys: ApiKeyRecord[] }

function apiKeysPath(): string {
  return join(stackRoot(), 'data', 'panel', 'api-keys.json')
}

function nowIso(): string {
  return new Date().toISOString()
}

export function parsePermission(raw: unknown): ApiKeyPermission | null {
  const value = String(raw || '').trim()
  return (API_KEY_PERMISSIONS as readonly string[]).includes(value) ? (value as ApiKeyPermission) : null
}

/**
 * Permission matrix: read_write includes read; deploy is separate and only opens
 * POST /api/sites/:domain/deploy (deploy.md §4). See decision-log Q4.
 */
export function permissionSatisfies(actual: ApiKeyPermission, required: ApiKeyPermission): boolean {
  if (required === 'deploy') return actual === 'deploy'
  if (required === 'read_write') return actual === 'read_write'
  return actual === 'read' || actual === 'read_write'
}

/** Pure: keep only well-formed, site-bound records (keys without siteDomain are dropped). */
export function sanitizeKeys(raw: unknown): ApiKeyRecord[] {
  const keys = Array.isArray((raw as ApiKeysFile | null)?.keys) ? (raw as ApiKeysFile).keys : []
  const out: ApiKeyRecord[] = []
  for (const k of keys) {
    if (!k || typeof k.key !== 'string' || typeof k.secretHash !== 'string') continue
    const siteDomain = typeof k.siteDomain === 'string' ? k.siteDomain.trim().toLowerCase() : ''
    const permission = parsePermission(k.permission)
    if (!siteDomain || !permission || !k.id) continue
    out.push({
      id: String(k.id),
      key: String(k.key),
      secretHash: String(k.secretHash),
      label: String(k.label || ''),
      permission,
      siteDomain,
      createdAt: String(k.createdAt || nowIso()),
      updatedAt: String(k.updatedAt || k.createdAt || nowIso())
    })
  }
  return out
}

async function readApiKeysFile(): Promise<ApiKeysFile> {
  try {
    return { keys: sanitizeKeys(JSON.parse(await readFile(apiKeysPath(), 'utf8'))) }
  } catch {
    return { keys: [] }
  }
}

async function writeApiKeysFile(data: ApiKeysFile): Promise<void> {
  const path = apiKeysPath()
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, JSON.stringify({ keys: data.keys }, null, 2), { encoding: 'utf8', mode: 0o600 })
}

function toPublic(record: ApiKeyRecord): ApiKeyPublic {
  return {
    id: record.id,
    key: record.key,
    label: record.label,
    permission: record.permission,
    siteDomain: record.siteDomain,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt
  }
}

export async function listApiKeys(siteDomain?: string): Promise<ApiKeyPublic[]> {
  const file = await readApiKeysFile()
  return file.keys
    .filter((k) => !siteDomain || k.siteDomain === siteDomain)
    .map(toPublic)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
}

export async function createApiKey(input: {
  label?: string
  permission?: unknown
  siteDomain: string
}): Promise<ApiKeyPublic & { secret: string }> {
  const label = String(input.label || '').trim().slice(0, 120)
  const permission = parsePermission(input.permission)
  if (!permission) {
    throw createError({ statusCode: 400, statusMessage: 'permission must be read, read_write or deploy' })
  }
  const siteDomain = input.siteDomain.trim().toLowerCase()
  if (!siteDomain) throw createError({ statusCode: 400, statusMessage: 'Site is required' })
  const secret = randomBytes(32).toString('base64url')
  const ts = nowIso()
  const record: ApiKeyRecord = {
    id: randomBytes(16).toString('hex'),
    key: `dpk_${randomBytes(24).toString('base64url')}`,
    secretHash: await bcrypt.hash(secret, 10),
    label: label || 'Untitled',
    permission,
    siteDomain,
    createdAt: ts,
    updatedAt: ts
  }
  const file = await readApiKeysFile()
  file.keys.push(record)
  await writeApiKeysFile(file)
  return { ...toPublic(record), secret }
}

export async function updateApiKeyLabel(id: string, labelRaw: string): Promise<ApiKeyPublic> {
  const file = await readApiKeysFile()
  const idx = file.keys.findIndex((k) => k.id === id)
  if (idx < 0) throw createError({ statusCode: 404, statusMessage: 'API key not found' })
  const label = String(labelRaw || '').trim().slice(0, 120)
  if (!label) throw createError({ statusCode: 400, statusMessage: 'Label is required' })
  file.keys[idx] = { ...file.keys[idx]!, label, updatedAt: nowIso() }
  await writeApiKeysFile(file)
  return toPublic(file.keys[idx]!)
}

export async function deleteApiKey(id: string): Promise<void> {
  const file = await readApiKeysFile()
  const next = file.keys.filter((k) => k.id !== id)
  if (next.length === file.keys.length) throw createError({ statusCode: 404, statusMessage: 'API key not found' })
  await writeApiKeysFile({ keys: next })
}

function safeEqualString(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

export async function verifyApiCredentials(apiKey: string, apiSecret: string): Promise<ApiKeyRecord | null> {
  const key = String(apiKey || '').trim()
  const secret = String(apiSecret || '').trim()
  if (!key || !secret) return null
  const file = await readApiKeysFile()
  const record = file.keys.find((k) => safeEqualString(k.key, key))
  if (!record) return null
  return (await bcrypt.compare(secret, record.secretHash)) ? record : null
}
