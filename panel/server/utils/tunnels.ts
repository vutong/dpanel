import { chmod, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { readRegistryJson, writeRegistryAtomic } from './cache-store'
import { parseScriptJson, runScript, stackRoot } from './stack'
import { extractTunnelToken, isTunnelId, parseTunnelToken } from './tunnel-token'

/**
 * Cloudflare Tunnels (Settings → Tunnels). The token stays on the host only
 * (/etc/cloudflared/dpanel/<id>.env, root 0600); the panel registry keeps metadata.
 * Each tunnel = systemd unit dpanel-tunnel-<tunnelId>.service (host-tunnel-host.sh).
 */
export type TunnelRecord = {
  /** Cloudflare tunnel UUID (token field `t`). */
  id: string
  /** Cloudflare account e-mail — tells which account the tunnel belongs to. */
  email: string
  /** Cloudflare account tag (token field `a`). */
  accountTag: string
  createdAt: string
}

export type TunnelHostUnit = { id: string; state: string; enabled: boolean }

export type TunnelHostStatus = {
  ok: boolean
  installed: boolean
  version: string
  legacyService: string
  units: TunnelHostUnit[]
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function registryPath(): string {
  return join(stackRoot(), 'data', 'panel', 'tunnels.json')
}

function tokenTmpDir(): string {
  return join(stackRoot(), 'data', 'panel', 'tunnel-tmp')
}

export async function listTunnelRecords(): Promise<TunnelRecord[]> {
  const data = await readRegistryJson<{ tunnels?: TunnelRecord[] }>(registryPath())
  return Array.isArray(data?.tunnels) ? data!.tunnels!.filter((t) => t && isTunnelId(t.id)) : []
}

async function writeTunnelRecords(tunnels: TunnelRecord[]): Promise<void> {
  await writeRegistryAtomic(registryPath(), { tunnels })
}

async function hostTunnel<T extends Record<string, unknown>>(args: string[], timeoutMs = 120_000): Promise<T> {
  const out = await runScript('host-tunnel.sh', args, timeoutMs)
  const parsed = parseScriptJson<T & { ok?: boolean; error?: string }>(out)
  if (parsed.ok === false) throw new Error(String(parsed.error || 'Tunnel command failed'))
  return parsed
}

export async function tunnelHostStatus(): Promise<TunnelHostStatus> {
  return hostTunnel<TunnelHostStatus>(['status'], 60_000)
}

export async function installCloudflared(): Promise<TunnelHostStatus> {
  return hostTunnel<TunnelHostStatus>(['install'], 300_000)
}

let busy = false

async function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  if (busy) throw new Error('Another tunnel operation is running — try again in a moment')
  busy = true
  try {
    return await fn()
  } finally {
    busy = false
  }
}

export async function addTunnel(input: { email: string; token: string }) {
  const email = String(input.email || '').trim().toLowerCase()
  if (!EMAIL_RE.test(email) || email.length > 200) throw new Error('Enter the Cloudflare account e-mail')
  const token = extractTunnelToken(input.token)
  const { accountTag, tunnelId } = parseTunnelToken(token)

  return exclusive(async () => {
    const records = await listTunnelRecords()
    if (records.some((r) => r.id === tunnelId)) {
      throw new Error('This tunnel is already connected')
    }
    const dir = tokenTmpDir()
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await chmod(dir, 0o700).catch(() => {})
    const file = join(dir, `${tunnelId}.token`)
    await writeFile(file, `${token}\n`, { mode: 0o600 })
    let result: { id: string; state: string; log?: string }
    try {
      result = await hostTunnel<{ id: string; state: string; log?: string }>(['add', tunnelId], 300_000)
    } finally {
      await rm(file, { force: true })
    }
    const record: TunnelRecord = { id: tunnelId, email, accountTag, createdAt: new Date().toISOString() }
    await writeTunnelRecords([...records, record])
    return { tunnel: record, state: result.state, log: result.log || '' }
  })
}

export async function removeTunnel(id: string): Promise<void> {
  if (!isTunnelId(id)) throw new Error('Invalid tunnel id')
  await exclusive(async () => {
    await hostTunnel(['remove', id])
    const records = await listTunnelRecords()
    await writeTunnelRecords(records.filter((r) => r.id !== id))
  })
}

export async function restartTunnel(id: string): Promise<{ state: string }> {
  if (!isTunnelId(id)) throw new Error('Invalid tunnel id')
  return exclusive(() => hostTunnel<{ state: string }>(['restart', id], 60_000))
}

export async function tunnelLogs(id: string): Promise<string> {
  if (!isTunnelId(id)) throw new Error('Invalid tunnel id')
  const r = await hostTunnel<{ log: string }>(['logs', id], 60_000)
  return String(r.log || '')
}
