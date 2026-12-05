import { parseDocument } from 'yaml'
import { posix } from 'node:path'
import { validateCronSchedule } from './cron'
import { SERVICE_NAME_RE } from './names'
import type {
  Manifest,
  ManifestBuild,
  ManifestCron,
  ManifestError,
  ManifestHook,
  ManifestRuntime,
  ManifestService,
  ManifestStatic
} from './types'

/**
 * dpanel.yml parser + strict validator (manifest.md §1–4). Pure: no fs access except through
 * the optional `checkPath` callback (realpath / symlink checks done by the caller).
 * dpanel.yml is untrusted input: anything not in the spec is an error, never silently ignored.
 */

export const MANIFEST_MAX_BYTES = 64 * 1024
export const MAX_SERVICES = 6
export const MAX_VOLUMES = 5
export const MAX_CRON = 10
export const MAX_HOOKS = 5
export const MAX_ENV_GROUPS = 10
export const GROUP_NAME_RE = /^[a-z][a-z0-9-]{0,30}$/
export const IMAGE_RE =
  /^(?:[a-z0-9]+(?:[.-][a-z0-9]+)*\.[a-z]{2,}|[a-z0-9]+(?:[.-][a-z0-9]+)*:[0-9]{1,5}|localhost(?::[0-9]{1,5})?)(?:\/[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*){2,}$/
export const BUILD_ARG_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
export const TARGET_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/
export const HEALTH_PATH_RE = /^\/[A-Za-z0-9._~%/?=&+-]{0,255}$/
export const VOLUME_TARGET_RE = /^\/[A-Za-z0-9._@/+-]{0,255}$/
const FORBIDDEN_VOLUME_ROOTS = ['/proc', '/sys', '/dev']

const RUNTIMES: ManifestRuntime[] = ['docker', 'compose', 'image', 'static']
const TOP_KEYS = ['version', 'runtime', 'services', 'static', 'hooks', 'cron']
const SERVICE_KEYS = [
  'build',
  'image',
  'port',
  'public',
  'health',
  'command',
  'env',
  'resources',
  'volumes',
  'networks'
]
const BUILD_KEYS = ['context', 'dockerfile', 'target', 'args']
const HEALTH_KEYS = ['path', 'timeout']
const RESOURCE_KEYS = ['memory', 'cpus']
const HOOK_KEYS = ['service', 'run', 'timeout']
const CRON_KEYS = ['name', 'schedule', 'service', 'run', 'timeout']
const STATIC_KEYS = ['build', 'output', 'spa']

/** Result of a repo path check done by the caller (realpath inside apps/<domain>/). */
export type PathCheck = 'file' | 'dir' | 'missing' | 'outside'
export type CheckPath = (relPath: string) => PathCheck

export type ManifestResult =
  | { ok: true; manifest: Manifest; errors: []; warnings: ManifestError[] }
  | { ok: false; manifest: null; errors: ManifestError[]; warnings: ManifestError[] }

type Obj = Record<string, unknown>

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

class Ctx {
  errors: ManifestError[] = []
  warnings: ManifestError[] = []
  err(path: string, message: string) {
    this.errors.push({ path, message })
  }
  warn(path: string, message: string) {
    this.warnings.push({ path, message })
  }
  /** Report keys not in `allowed`. */
  keys(obj: Obj, allowed: string[], base: string) {
    for (const k of Object.keys(obj)) {
      if (!allowed.includes(k)) this.err(base ? `${base}.${k}` : k, 'unknown key')
    }
  }
}

/** Normalize a repo-relative path; null if absolute or escaping the repo. */
export function normalizeRepoPath(raw: string): string | null {
  if (!raw || raw.includes('\0') || raw.includes('\\')) return null
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw) || raw.startsWith('~')) return null
  const norm = posix.normalize(raw).replace(/\/+$/, '')
  if (norm === '..' || norm.startsWith('../') || norm.startsWith('/')) return null
  return norm === '' ? '.' : norm
}

/** Parse "256m" / "1g" / "1.5G" → MB. */
export function parseMemoryMb(raw: string): number | null {
  const m = /^(\d+(?:\.\d+)?)([mMgG])$/.exec(raw.trim())
  if (!m) return null
  const n = Number(m[1])
  const mb = m[2]!.toLowerCase() === 'g' ? n * 1024 : n
  return Number.isFinite(mb) ? Math.round(mb) : null
}

export function validateVolumeTarget(raw: string): string | null {
  if (!VOLUME_TARGET_RE.test(raw)) return 'Must be an absolute path (letters, digits, . _ - / @ +)'
  const norm = posix.normalize(raw).replace(/\/+$/, '') || '/'
  if (norm !== raw.replace(/\/+$/, '') || raw.split('/').includes('..')) return 'Path must be normalized (no .. or //)'
  if (norm === '/') return 'Cannot mount over /'
  for (const root of FORBIDDEN_VOLUME_ROOTS) {
    if (norm === root || norm.startsWith(`${root}/`)) return `Cannot mount under ${root}`
  }
  return null
}

function str(ctx: Ctx, v: unknown, path: string, max = 4096): string | null {
  if (typeof v !== 'string') {
    ctx.err(path, 'Must be a string')
    return null
  }
  if (v.includes('\0')) {
    ctx.err(path, 'Contains a NUL byte')
    return null
  }
  if (v.length > max) {
    ctx.err(path, `Too long (max ${max} characters)`)
    return null
  }
  return v
}

function int(ctx: Ctx, v: unknown, path: string, min: number, max: number): number | null {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    ctx.err(path, `Must be an integer from ${min} to ${max}`)
    return null
  }
  return v
}

function strArray(ctx: Ctx, v: unknown, path: string, maxItems: number, maxLen = 4096): string[] | null {
  if (!Array.isArray(v)) {
    ctx.err(path, 'Must be an array of strings')
    return null
  }
  if (v.length === 0) {
    ctx.err(path, 'Must not be empty')
    return null
  }
  if (v.length > maxItems) {
    ctx.err(path, `At most ${maxItems} items`)
    return null
  }
  const out: string[] = []
  v.forEach((item, i) => {
    const s = str(ctx, item, `${path}.${i}`, maxLen)
    if (s !== null) out.push(s)
  })
  return out.length === v.length ? out : null
}

function repoPath(
  ctx: Ctx,
  v: unknown,
  path: string,
  expect: 'file' | 'dir',
  checkPath?: CheckPath
): string | null {
  const raw = str(ctx, v, path, 512)
  if (raw === null) return null
  const norm = normalizeRepoPath(raw)
  if (norm === null) {
    ctx.err(path, 'Must be a relative path inside the repo (no absolute path, no ..)')
    return null
  }
  if (checkPath) {
    const found = checkPath(norm)
    if (found === 'outside') {
      ctx.err(path, 'Resolves outside the repo (symlink)')
      return null
    }
    if (found === 'missing') {
      ctx.err(path, expect === 'file' ? 'File not found in the repo' : 'Folder not found in the repo')
      return null
    }
    if (found !== expect) {
      ctx.err(path, expect === 'file' ? 'Must be a file' : 'Must be a folder')
      return null
    }
  }
  return norm
}

function parseBuild(ctx: Ctx, v: unknown, base: string, checkPath?: CheckPath): ManifestBuild | null {
  if (v === undefined || v === null) {
    return parseBuild(ctx, {}, base, checkPath)
  }
  if (!isObj(v)) {
    ctx.err(base, 'Must be a mapping')
    return null
  }
  ctx.keys(v, BUILD_KEYS, base)
  const context = v.context === undefined ? '.' : repoPath(ctx, v.context, `${base}.context`, 'dir', checkPath)
  const dockerfile =
    v.dockerfile === undefined
      ? repoPath(ctx, 'Dockerfile', `${base}.dockerfile`, 'file', checkPath)
      : repoPath(ctx, v.dockerfile, `${base}.dockerfile`, 'file', checkPath)
  let target: string | null = null
  if (v.target !== undefined) {
    const t = str(ctx, v.target, `${base}.target`, 64)
    if (t !== null && !TARGET_RE.test(t)) ctx.err(`${base}.target`, 'Invalid stage name')
    else target = t
  }
  const args: Record<string, string> = {}
  if (v.args !== undefined) {
    if (!isObj(v.args)) {
      ctx.err(`${base}.args`, 'Must be a mapping of NAME: value')
    } else {
      const entries = Object.entries(v.args)
      if (entries.length > 50) ctx.err(`${base}.args`, 'At most 50 build args')
      for (const [k, val] of entries) {
        const p = `${base}.args.${k}`
        if (!BUILD_ARG_RE.test(k)) {
          ctx.err(p, 'Invalid build arg name')
          continue
        }
        if (typeof val === 'number' || typeof val === 'boolean') {
          args[k] = String(val)
          continue
        }
        const s = str(ctx, val, p, 2048)
        if (s !== null) args[k] = s
      }
    }
  }
  if (context === null || dockerfile === null) return null
  return { context, dockerfile, target, args }
}

function parseService(
  ctx: Ctx,
  name: string,
  v: unknown,
  runtime: ManifestRuntime,
  checkPath?: CheckPath
): ManifestService | null {
  const base = `services.${name}`
  if (!SERVICE_NAME_RE.test(name)) {
    ctx.err(base, 'Service name must match ^[a-z][a-z0-9-]{0,30}$')
    return null
  }
  if (v === null || v === undefined) v = {}
  if (!isObj(v)) {
    ctx.err(base, 'Must be a mapping')
    return null
  }
  const errorsBefore = ctx.errors.length
  ctx.keys(v, SERVICE_KEYS, base)

  let build: ManifestBuild | null = null
  let image: string | null = null
  if (runtime === 'image') {
    if (v.build !== undefined) ctx.err(`${base}.build`, 'Not allowed for runtime image (use image)')
    if (v.image === undefined) {
      ctx.err(`${base}.image`, 'Required for runtime image')
    } else {
      const s = str(ctx, v.image, `${base}.image`, 255)
      if (s !== null) {
        const lastSlash = s.lastIndexOf('/')
        if (s.includes('@') || s.slice(lastSlash + 1).includes(':')) {
          ctx.err(`${base}.image`, 'Must not contain a tag or digest — the deploy request gives the tag')
        } else if (!IMAGE_RE.test(s)) {
          ctx.err(`${base}.image`, 'Must look like registry/owner/name, e.g. ghcr.io/owner/app')
        } else {
          image = s
        }
      }
    }
  } else {
    if (v.image !== undefined) ctx.err(`${base}.image`, 'Only allowed for runtime image')
    build = parseBuild(ctx, v.build, `${base}.build`, checkPath)
  }

  let isPublic = false
  if (v.public !== undefined) {
    if (typeof v.public !== 'boolean') ctx.err(`${base}.public`, 'Must be true or false')
    else isPublic = v.public
  }

  let port: number | null = null
  if (v.port !== undefined) port = int(ctx, v.port, `${base}.port`, 1, 65535)
  if (isPublic && v.port === undefined) ctx.err(`${base}.port`, 'Required when public is true')

  let healthPath: string | null = null
  let healthTimeout = 60
  if (v.health !== undefined) {
    if (!isObj(v.health)) {
      ctx.err(`${base}.health`, 'Must be a mapping')
    } else {
      ctx.keys(v.health, HEALTH_KEYS, `${base}.health`)
      if (v.health.path !== undefined) {
        const p = str(ctx, v.health.path, `${base}.health.path`, 256)
        if (p !== null && !HEALTH_PATH_RE.test(p)) {
          ctx.err(`${base}.health.path`, 'Must start with / and contain only URL-safe characters')
        } else healthPath = p
      }
      if (v.health.timeout !== undefined) {
        const t = int(ctx, v.health.timeout, `${base}.health.timeout`, 5, 600)
        if (t !== null) healthTimeout = t
      }
      if (v.port === undefined) ctx.err(`${base}.health`, 'health needs a port')
    }
  }

  let command: string[] | null = null
  if (v.command !== undefined) command = strArray(ctx, v.command, `${base}.command`, 64)

  const env: string[] = []
  if (v.env !== undefined) {
    if (!Array.isArray(v.env)) ctx.err(`${base}.env`, 'Must be an array of group names')
    else {
      if (v.env.length > MAX_ENV_GROUPS) ctx.err(`${base}.env`, `At most ${MAX_ENV_GROUPS} groups`)
      v.env.forEach((g, i) => {
        if (typeof g !== 'string' || !GROUP_NAME_RE.test(g)) {
          ctx.err(`${base}.env.${i}`, 'Group name must match ^[a-z][a-z0-9-]{0,30}$')
        } else if (env.includes(g)) {
          ctx.err(`${base}.env.${i}`, 'Duplicate group')
        } else env.push(g)
      })
    }
  }

  let memoryMb: number | null = null
  let cpus: number | null = null
  if (v.resources !== undefined) {
    if (!isObj(v.resources)) ctx.err(`${base}.resources`, 'Must be a mapping')
    else {
      ctx.keys(v.resources, RESOURCE_KEYS, `${base}.resources`)
      if (v.resources.memory !== undefined) {
        const raw = typeof v.resources.memory === 'string' ? v.resources.memory : ''
        const mb = parseMemoryMb(raw)
        if (mb === null || mb < 16 || mb > 1024 * 1024) {
          ctx.err(`${base}.resources.memory`, 'Use a size like 256m or 1g (min 16m)')
        } else memoryMb = mb
      }
      if (v.resources.cpus !== undefined) {
        const c = v.resources.cpus
        if (typeof c !== 'number' || !Number.isFinite(c) || c <= 0 || c > 64) {
          ctx.err(`${base}.resources.cpus`, 'Must be a number greater than 0 (max 64)')
        } else cpus = Math.round(c * 100) / 100
      }
    }
  }

  const volumes: { name: string; target: string }[] = []
  if (v.volumes !== undefined) {
    if (!isObj(v.volumes)) ctx.err(`${base}.volumes`, 'Must be a mapping of name: /path/in/container')
    else {
      const entries = Object.entries(v.volumes)
      if (entries.length > MAX_VOLUMES) ctx.err(`${base}.volumes`, `At most ${MAX_VOLUMES} volumes`)
      for (const [vname, target] of entries) {
        const p = `${base}.volumes.${vname}`
        if (!GROUP_NAME_RE.test(vname)) {
          ctx.err(p, 'Volume name must match ^[a-z][a-z0-9-]{0,30}$')
          continue
        }
        const t = str(ctx, target, p, 256)
        if (t === null) continue
        const bad = validateVolumeTarget(t)
        if (bad) ctx.err(p, bad)
        else if (volumes.some((x) => x.target === t)) ctx.err(p, 'Two volumes use the same path')
        else volumes.push({ name: vname, target: t.replace(/\/+$/, '') })
      }
    }
  }

  const networks: 'dpanel-api'[] = []
  if (v.networks !== undefined) {
    if (!Array.isArray(v.networks)) ctx.err(`${base}.networks`, 'Must be an array')
    else
      v.networks.forEach((n, i) => {
        if (n !== 'dpanel-api') ctx.err(`${base}.networks.${i}`, 'Only dpanel-api is allowed')
        else if (!networks.includes('dpanel-api')) networks.push('dpanel-api')
      })
  }

  if (ctx.errors.length > errorsBefore) return null
  return {
    name,
    build,
    image,
    port,
    public: isPublic,
    health: { path: healthPath, timeout: healthTimeout },
    command,
    env,
    resources: { memoryMb, cpus },
    volumes,
    networks
  }
}

function parseHooks(ctx: Ctx, v: unknown, services: string[]): Manifest['hooks'] {
  const out: Manifest['hooks'] = { preSwitch: [], postDeploy: [] }
  if (v === undefined || v === null) return out
  if (!isObj(v)) {
    ctx.err('hooks', 'Must be a mapping')
    return out
  }
  ctx.keys(v, ['preSwitch', 'postDeploy'], 'hooks')
  for (const kind of ['preSwitch', 'postDeploy'] as const) {
    const list = v[kind]
    if (list === undefined) continue
    const base = `hooks.${kind}`
    if (!Array.isArray(list)) {
      ctx.err(base, 'Must be an array')
      continue
    }
    if (list.length > MAX_HOOKS) ctx.err(base, `At most ${MAX_HOOKS} hooks`)
    list.forEach((item, i) => {
      const p = `${base}.${i}`
      if (!isObj(item)) {
        ctx.err(p, 'Must be a mapping { service, run, timeout }')
        return
      }
      ctx.keys(item, HOOK_KEYS, p)
      const service = typeof item.service === 'string' ? item.service : ''
      if (!services.includes(service)) ctx.err(`${p}.service`, 'Must be one of the services')
      const run = strArray(ctx, item.run, `${p}.run`, 64)
      let timeout = 120
      if (item.timeout !== undefined) {
        const t = int(ctx, item.timeout, `${p}.timeout`, 1, 900)
        if (t !== null) timeout = t
      }
      if (run && services.includes(service)) out[kind].push({ service, run, timeout } satisfies ManifestHook)
    })
  }
  return out
}

function parseCron(ctx: Ctx, v: unknown, services: string[]): ManifestCron[] {
  const out: ManifestCron[] = []
  if (v === undefined || v === null) return out
  if (!Array.isArray(v)) {
    ctx.err('cron', 'Must be an array')
    return out
  }
  if (v.length > MAX_CRON) ctx.err('cron', `At most ${MAX_CRON} jobs`)
  const names = new Set<string>()
  v.forEach((item, i) => {
    const p = `cron.${i}`
    if (!isObj(item)) {
      ctx.err(p, 'Must be a mapping { name, schedule, service, run, timeout }')
      return
    }
    ctx.keys(item, CRON_KEYS, p)
    const name = typeof item.name === 'string' ? item.name : ''
    let ok = true
    if (!GROUP_NAME_RE.test(name)) {
      ctx.err(`${p}.name`, 'Must match ^[a-z][a-z0-9-]{0,30}$')
      ok = false
    } else if (names.has(name)) {
      ctx.err(`${p}.name`, 'Duplicate job name')
      ok = false
    }
    names.add(name)
    const schedule = str(ctx, item.schedule, `${p}.schedule`, 120)
    if (schedule !== null) {
      const bad = validateCronSchedule(schedule)
      if (bad) {
        ctx.err(`${p}.schedule`, bad)
        ok = false
      }
    } else ok = false
    const service = typeof item.service === 'string' ? item.service : ''
    if (!services.includes(service)) {
      ctx.err(`${p}.service`, 'Must be one of the services')
      ok = false
    }
    const run = strArray(ctx, item.run, `${p}.run`, 64)
    let timeout = 300
    if (item.timeout !== undefined) {
      const t = int(ctx, item.timeout, `${p}.timeout`, 1, 900)
      if (t !== null) timeout = t
      else ok = false
    }
    if (ok && run && schedule !== null) {
      out.push({ name, schedule: schedule.trim().split(/\s+/).join(' '), service, run, timeout })
    }
  })
  return out
}

function parseStatic(ctx: Ctx, v: unknown, checkPath?: CheckPath): ManifestStatic | null {
  if (v === undefined || v === null) v = {}
  if (!isObj(v)) {
    ctx.err('static', 'Must be a mapping')
    return null
  }
  ctx.keys(v, STATIC_KEYS, 'static')
  let build: string | null = null
  if (v.build !== undefined) {
    build = str(ctx, v.build, 'static.build', 2000)
    if (build !== null && !build.trim()) {
      ctx.err('static.build', 'Must not be empty')
      build = null
    }
  }
  let output: string | null = '.'
  if (v.output !== undefined) {
    // The output folder may only exist after the build → only check symlinks when no build.
    output = repoPath(ctx, v.output, 'static.output', 'dir', build ? undefined : checkPath)
  }
  let spa = false
  if (v.spa !== undefined) {
    if (typeof v.spa !== 'boolean') ctx.err('static.spa', 'Must be true or false')
    else spa = v.spa
  }
  if (output === null) return null
  return { build, output, spa }
}

/** Validate an already-parsed object (tests and parseManifest). */
export function validateManifest(raw: unknown, checkPath?: CheckPath): ManifestResult {
  const ctx = new Ctx()
  if (!isObj(raw)) {
    ctx.err('', 'dpanel.yml must be a mapping (key: value)')
    return { ok: false, manifest: null, errors: ctx.errors, warnings: ctx.warnings }
  }
  ctx.keys(raw, TOP_KEYS, '')

  if (raw.version !== 1) ctx.err('version', 'Must be 1')

  const runtime = raw.runtime
  if (typeof runtime !== 'string' || !(RUNTIMES as string[]).includes(runtime)) {
    ctx.err('runtime', 'Must be one of: docker, compose, image, static')
    return { ok: false, manifest: null, errors: ctx.errors, warnings: ctx.warnings }
  }
  const rt = runtime as ManifestRuntime

  const services: ManifestService[] = []
  let staticCfg: ManifestStatic | null = null

  if (rt === 'static') {
    if (raw.services !== undefined) ctx.err('services', 'Not allowed for runtime static')
    if (raw.hooks !== undefined) ctx.err('hooks', 'Not allowed for runtime static (no containers)')
    if (raw.cron !== undefined) ctx.err('cron', 'Not allowed for runtime static (no containers)')
    staticCfg = parseStatic(ctx, raw.static, checkPath)
  } else {
    if (raw.static !== undefined) ctx.err('static', 'Only allowed for runtime static')
    if (!isObj(raw.services) || Object.keys(raw.services).length === 0) {
      ctx.err('services', 'Required: at least one service')
    } else {
      const names = Object.keys(raw.services)
      if ((rt === 'docker' || rt === 'image') && names.length !== 1) {
        ctx.err('services', `runtime ${rt} has exactly 1 service — use compose for several`)
      }
      if (names.length > MAX_SERVICES) ctx.err('services', `At most ${MAX_SERVICES} services`)
      for (const name of names) {
        const svc = parseService(ctx, name, raw.services[name], rt, checkPath)
        if (svc) services.push(svc)
      }
      const publicCount = names.filter((n) => {
        const s = (raw.services as Obj)[n]
        return isObj(s) && s.public === true
      }).length
      if (publicCount !== 1) ctx.err('services', 'Exactly one service must have public: true')
      for (const s of services) {
        if (s.networks.includes('dpanel-api')) {
          ctx.warn(
            `services.${s.name}.networks`,
            'dpanel-api is connected only after the admin enables Internal API for this site'
          )
        }
      }
    }
  }

  const serviceNames = isObj(raw.services) ? Object.keys(raw.services) : []
  const hooks = rt === 'static' ? { preSwitch: [], postDeploy: [] } : parseHooks(ctx, raw.hooks, serviceNames)
  const cron = rt === 'static' ? [] : parseCron(ctx, raw.cron, serviceNames)

  if (ctx.errors.length > 0) {
    return { ok: false, manifest: null, errors: ctx.errors, warnings: ctx.warnings }
  }
  return {
    ok: true,
    manifest: { version: 1, runtime: rt, services, static: staticCfg, hooks, cron },
    errors: [],
    warnings: ctx.warnings
  }
}

/** Parse YAML text (size limit, no custom tags, duplicate keys rejected) then validate. */
export function parseManifest(text: string, checkPath?: CheckPath): ManifestResult {
  if (Buffer.byteLength(text, 'utf8') > MANIFEST_MAX_BYTES) {
    return {
      ok: false,
      manifest: null,
      errors: [{ path: '', message: 'dpanel.yml is larger than 64 KB' }],
      warnings: []
    }
  }
  const doc = parseDocument(text, {
    schema: 'core',
    merge: false,
    uniqueKeys: true,
    prettyErrors: false,
    strict: true
  })
  if (doc.errors.length > 0) {
    return {
      ok: false,
      manifest: null,
      errors: doc.errors.slice(0, 20).map((e) => ({ path: '', message: `YAML: ${e.message.split('\n')[0]}` })),
      warnings: []
    }
  }
  let data: unknown
  try {
    data = doc.toJS({ maxAliasCount: 100 })
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'invalid YAML'
    return { ok: false, manifest: null, errors: [{ path: '', message: `YAML: ${msg}` }], warnings: [] }
  }
  return validateManifest(data, checkPath)
}
