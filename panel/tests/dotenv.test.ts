import { describe, expect, it } from 'vitest'
import { DOTENV_MAX_BYTES, parseDotenv } from '../server/utils/runtime/dotenv'

function vars(text: string): Record<string, string> {
  const r = parseDotenv(text)
  if (!r.ok) throw new Error(r.error)
  return r.vars
}

describe('parseDotenv (repo .env, isolation.md §4.1)', () => {
  it('reads KEY=value, skips comments and blank lines', () => {
    expect(vars('# MongoDB\n\nNUXT_MONGODB_URI=mongodb+srv://u:p@h/?w=majority\nNUXT_DOMAIN=\n')).toEqual({
      NUXT_MONGODB_URI: 'mongodb+srv://u:p@h/?w=majority',
      NUXT_DOMAIN: ''
    })
  })

  it('handles CRLF, BOM and export prefix', () => {
    expect(vars('\uFEFFexport A=1\r\nB = 2 \r\n')).toEqual({ A: '1', B: '2' })
  })

  it('strips inline comments only for unquoted values', () => {
    expect(vars('A=1 # note\nB="x # y"\nC=a#b')).toEqual({ A: '1', B: 'x # y', C: 'a#b' })
  })

  it('double quotes unescape and may span lines; single quotes are literal', () => {
    expect(vars('A="l1\\nl2"\nB="first\nsecond"\nC=\'$HOME\\n\'')).toEqual({ A: 'l1\nl2', B: 'first\nsecond', C: '$HOME\\n' })
  })

  it('expands earlier keys only, \\$ keeps a dollar', () => {
    expect(vars('HOST=example.com\nURL=https://${HOST}/x\nP=\\$5\nU=$MISSING')).toEqual({
      HOST: 'example.com',
      URL: 'https://example.com/x',
      P: '$5',
      U: ''
    })
  })

  it('keeps lowercase names, last duplicate wins, reports bad lines', () => {
    const r = parseDotenv('a_b=1\nA=1\nA=2\nnot an assignment\n1BAD=x')
    expect(r).toEqual({ ok: true, vars: { a_b: '1', A: '2' }, skippedLines: [4, 5] })
  })

  it('rejects files over the size limit', () => {
    const r = parseDotenv(`A=${'x'.repeat(DOTENV_MAX_BYTES)}`)
    expect(r.ok).toBe(false)
  })
})
