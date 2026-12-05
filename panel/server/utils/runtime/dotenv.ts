/**
 * Repo `.env` (isolation.md §4.1): dotenv syntax as Node projects use it locally
 * (`nuxt dev`, `dotenv`). Pure — unit tested.
 *
 * - `KEY=value`, optional `export ` prefix; blank lines and `#` comments skipped.
 * - Unquoted value: trimmed, ` #comment` at the end removed.
 * - `"..."`: \n \r \t \" \\ escapes, may span lines. `'...'`: literal, may span lines.
 * - `${NAME}` / `$NAME` expand to a key defined earlier in the same file, else empty; `\$` keeps `$`.
 *   Single-quoted values are not expanded.
 * - Lines that are not assignments are skipped (reported), a repeated key keeps the last value.
 */
export const DOTENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
export const DOTENV_MAX_BYTES = 64 * 1024
export const DOTENV_MAX_VARS = 500

export type DotenvResult =
  | { ok: true; vars: Record<string, string>; skippedLines: number[] }
  | { ok: false; error: string }

function unescapeDouble(s: string): string {
  return s.replace(/\\([nrt"\\])/g, (_, c: string) => {
    if (c === 'n') return '\n'
    if (c === 'r') return '\r'
    if (c === 't') return '\t'
    return c
  })
}

function expand(value: string, vars: Record<string, string>): string {
  return value
    .replace(/\\\$/g, '\u0000')
    .replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (_, braced: string | undefined, plain: string | undefined) => {
      const name = braced ?? plain ?? ''
      return Object.prototype.hasOwnProperty.call(vars, name) ? vars[name]! : ''
    })
    .replace(/\u0000/g, '$')
}

/** Index of the closing quote in `s` from `start`, or -1. Backslash escapes only inside double quotes. */
function closingQuote(s: string, quote: string, start: number): number {
  for (let i = start; i < s.length; i++) {
    if (quote === '"' && s[i] === '\\') {
      i++
      continue
    }
    if (s[i] === quote) return i
  }
  return -1
}

export function parseDotenv(text: string): DotenvResult {
  if (Buffer.byteLength(text, 'utf8') > DOTENV_MAX_BYTES) return { ok: false, error: '.env is larger than 64 KB' }
  if (text.includes('\0')) return { ok: false, error: '.env contains a NUL byte' }
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  const vars: Record<string, string> = {}
  const skippedLines: number[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const body = trimmed.replace(/^export\s+/, '')
    const eq = body.indexOf('=')
    const name = eq > 0 ? body.slice(0, eq).trim() : ''
    if (!DOTENV_NAME_RE.test(name)) {
      skippedLines.push(i + 1)
      continue
    }
    const raw = body.slice(eq + 1).trimStart()
    const quote = raw[0]

    if (quote === '"' || quote === "'") {
      let rest = raw.slice(1)
      let close = closingQuote(rest, quote, 0)
      let j = i
      while (close === -1 && j + 1 < lines.length) {
        j++
        const startOfNext = rest.length + 1
        rest = `${rest}\n${lines[j]!}`
        close = closingQuote(rest, quote, startOfNext)
      }
      if (close === -1) {
        // Unclosed quote: treat the line as an unquoted value, like dotenv.
        vars[name] = expand(raw.trim(), vars)
        continue
      }
      i = j
      const inner = rest.slice(0, close)
      vars[name] = quote === "'" ? inner : expand(unescapeDouble(inner), vars)
      continue
    }

    const hash = raw.search(/\s#/)
    const value = (hash === -1 ? raw : raw.slice(0, hash)).trim()
    vars[name] = expand(value, vars)
  }

  if (Object.keys(vars).length > DOTENV_MAX_VARS) return { ok: false, error: `.env has more than ${DOTENV_MAX_VARS} variables` }
  return { ok: true, vars, skippedLines }
}
