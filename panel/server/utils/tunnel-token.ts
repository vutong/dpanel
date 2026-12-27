/** Pure helpers for Cloudflare tunnel tokens (unit-tested; no fs / shell). */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export function isTunnelId(v: string): boolean {
  return UUID_RE.test(v)
}

/**
 * Accept the bare token or the whole command Cloudflare shows
 * (`sudo cloudflared service install <token>` / `cloudflared tunnel run --token <token>`).
 */
export function extractTunnelToken(input: string): string {
  const parts = String(input || '').trim().split(/\s+/).filter(Boolean)
  return parts[parts.length - 1] || ''
}

/** Cloudflare API token (`cfut_…` / `cfat_…`, or 40 characters without a prefix). */
export function parseCloudflareApiToken(input: string): string {
  const token = String(input || '').trim().replace(/^Bearer\s+/i, '')
  if (token.startsWith('eyJ')) throw new Error('This is a tunnel token, not a Cloudflare API token')
  if (/^cfk_/.test(token) || /^[0-9a-f]{37}$/.test(token)) {
    throw new Error('This is the Global API Key. Create an API token instead')
  }
  if (!/^[A-Za-z0-9_-]{30,256}$/.test(token)) throw new Error('Invalid Cloudflare API token')
  return token
}

/** Token = base64 JSON { a: account tag, t: tunnel UUID, s: secret }. */
export function parseTunnelToken(token: string): { accountTag: string; tunnelId: string } {
  if (!/^[A-Za-z0-9+/=_-]{40,4096}$/.test(token)) {
    throw new Error('Invalid tunnel token')
  }
  let data: { a?: unknown; t?: unknown; s?: unknown }
  try {
    data = JSON.parse(Buffer.from(token.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'))
  } catch {
    throw new Error('Invalid tunnel token (not a Cloudflare tunnel token)')
  }
  const accountTag = String(data?.a || '')
  const tunnelId = String(data?.t || '').toLowerCase()
  if (!/^[0-9a-f]{32}$/i.test(accountTag) || !UUID_RE.test(tunnelId) || !data?.s) {
    throw new Error('Invalid tunnel token (missing account / tunnel id / secret)')
  }
  return { accountTag: accountTag.toLowerCase(), tunnelId }
}
