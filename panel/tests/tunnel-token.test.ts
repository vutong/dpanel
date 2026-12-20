import { describe, expect, it } from 'vitest'
import { extractTunnelToken, parseTunnelToken } from '../server/utils/tunnel-token'

const ACCOUNT = '0123456789abcdef0123456789abcdef'
const TUNNEL = '11111111-2222-4333-8444-555555555555'
const token = Buffer.from(JSON.stringify({ a: ACCOUNT, t: TUNNEL, s: 'c2VjcmV0LXZhbHVlLWZvci10ZXN0cw==' })).toString('base64')

describe('tunnel token', () => {
  it('parses account tag and tunnel id', () => {
    expect(parseTunnelToken(token)).toEqual({ accountTag: ACCOUNT, tunnelId: TUNNEL })
  })

  it('extracts the token from the cloudflared command line', () => {
    expect(extractTunnelToken(`sudo cloudflared service install ${token}`)).toBe(token)
    expect(extractTunnelToken(`  ${token}\n`)).toBe(token)
  })

  it('rejects garbage and tokens without a secret', () => {
    expect(() => parseTunnelToken('not a token')).toThrow()
    expect(() => parseTunnelToken('x'.repeat(60))).toThrow()
    const noSecret = Buffer.from(JSON.stringify({ a: ACCOUNT, t: TUNNEL })).toString('base64')
    expect(() => parseTunnelToken(noSecret)).toThrow()
  })
})
