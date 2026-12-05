/**
 * Env group content: pure parse/serialize (deploy.md §6, isolation.md §4).
 * Stored encrypted as JSON { NAME: value }; the editor uses KEY=value lines.
 */
export const ENV_NAME_RE = /^[A-Z_][A-Z0-9_]*$/
export const ENV_GROUP_MAX_BYTES = 64 * 1024
export const ENV_MAX_VARS = 500

export type EnvVars = Record<string, string>

export type EnvParseResult = { ok: true; vars: EnvVars } | { ok: false; errors: { line: number; message: string }[] }

/** Parse KEY=value lines. Blank lines and # comments ignored. Optional matching quotes stripped. */
export function parseEnvText(text: string): EnvParseResult {
  if (Buffer.byteLength(text, 'utf8') > ENV_GROUP_MAX_BYTES) {
    return { ok: false, errors: [{ line: 0, message: 'Group is larger than 64 KB' }] }
  }
  if (text.includes('\0')) return { ok: false, errors: [{ line: 0, message: 'Contains a NUL byte' }] }
  const vars: EnvVars = {}
  const errors: { line: number; message: string }[] = []
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim()
    if (!line || line.startsWith('#')) return
    const eq = line.indexOf('=')
    const name = (eq < 0 ? line : line.slice(0, eq)).trim().replace(/^export\s+/, '')
    if (eq < 0) {
      errors.push({ line: i + 1, message: `Missing = after ${name.slice(0, 40)}` })
      return
    }
    if (!ENV_NAME_RE.test(name)) {
      errors.push({ line: i + 1, message: `Invalid name "${name.slice(0, 40)}" — use A-Z, 0-9, _ (not starting with a digit)` })
      return
    }
    let value = line.slice(eq + 1).trim()
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
      value = value.slice(1, -1)
    }
    if (Object.prototype.hasOwnProperty.call(vars, name)) {
      errors.push({ line: i + 1, message: `Duplicate name ${name}` })
      return
    }
    vars[name] = value
  })
  if (Object.keys(vars).length > ENV_MAX_VARS) errors.push({ line: 0, message: `At most ${ENV_MAX_VARS} variables` })
  return errors.length ? { ok: false, errors } : { ok: true, vars }
}

/** Validate a vars object from the API (PUT body). */
export function validateEnvVars(input: unknown): EnvParseResult {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, errors: [{ line: 0, message: 'vars must be an object { NAME: value }' }] }
  }
  const vars: EnvVars = {}
  const errors: { line: number; message: string }[] = []
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (!ENV_NAME_RE.test(k)) errors.push({ line: 0, message: `Invalid name "${k.slice(0, 40)}"` })
    else if (typeof v !== 'string' || v.includes('\0')) errors.push({ line: 0, message: `${k}: value must be a string` })
    else vars[k] = v
  }
  if (Buffer.byteLength(JSON.stringify(vars), 'utf8') > ENV_GROUP_MAX_BYTES) {
    errors.push({ line: 0, message: 'Group is larger than 64 KB' })
  }
  return errors.length ? { ok: false, errors } : { ok: true, vars }
}
