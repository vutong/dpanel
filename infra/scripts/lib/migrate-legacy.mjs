#!/usr/bin/env node
// ONE-OFF helper of infra/scripts/migrate-legacy-sites.sh (move sites of a pre-runtime dpanel to
// the runtime model). Delete both files once every VPS has migrated — nothing else uses them.
//
//   plan <domain> <node|php> [commit]   write plan + "building" release for the code already in
//                                       apps/<domain> (no git pull); print the release id
//
// Mirrors panel/server/utils/runtime: plan.ts (nodePresetPlan / phpPresetPlan), deploy.ts
// (snapshotRepoDotenv, release record), dotenv.ts (parseDotenv), secrets.ts (envelope),
// names.ts (releaseId, container / image names), resources.ts (splitResources, one service).
// Never prints env values.
import { createCipheriv, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const STACK_ROOT = process.env.STACK_ROOT || '/opt/stack'
const DOMAIN_RE = /^[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?$/
const RELEASE_RE = /^\d{8}-\d{6}-[a-z0-9]{1,7}$/
const DOTENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
const DOTENV_MAX_BYTES = 64 * 1024
const DOTENV_MAX_VARS = 500
const PHP_PRESET_IMAGE = 'dpanel/php-preset:8.3'

function die(msg) {
  process.stderr.write(`[dpanel] ERROR: ${msg}\n`)
  process.exit(1)
}

function info(msg) {
  process.stderr.write(`[dpanel] ${msg}\n`)
}

function fileSlug(domain) {
  return domain.replace(/\./g, '-').replace(/[^a-zA-Z0-9-]/g, '')
}

function readJson(path, fallback) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return fallback
  }
}

function writeAtomic(path, text, mode) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, text, { mode })
  chmodSync(tmp, mode)
  renameSync(tmp, path)
}

// ——— secrets.ts ———

function secretsKey() {
  let raw = process.env.DPANEL_SECRETS_KEY || ''
  if (!raw) {
    try {
      const m = /^DPANEL_SECRETS_KEY=(.*)$/m.exec(readFileSync(join(STACK_ROOT, '.env'), 'utf8'))
      if (m) raw = m[1].trim().replace(/^["']|["']$/g, '')
    } catch {
      /* no .env */
    }
  }
  const key = Buffer.from(raw.trim(), 'base64')
  if (key.length !== 32) die('DPANEL_SECRETS_KEY missing or not 32 bytes — run: sudo dpanel update')
  return key
}

function encryptString(plain, key) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return JSON.stringify({ v: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') })
}

// ——— dotenv.ts (parseDotenv) ———

function unescapeDouble(s) {
  return s.replace(/\\([nrt"\\])/g, (_, c) => (c === 'n' ? '\n' : c === 'r' ? '\r' : c === 't' ? '\t' : c))
}

function expand(value, vars) {
  return value
    .replace(/\\\$/g, '\u0000')
    .replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (_, braced, plain) => {
      const name = braced ?? plain ?? ''
      return Object.prototype.hasOwnProperty.call(vars, name) ? vars[name] : ''
    })
    .replace(/\u0000/g, '$')
}

function closingQuote(s, quote, start) {
  for (let i = start; i < s.length; i++) {
    if (quote === '"' && s[i] === '\\') {
      i++
      continue
    }
    if (s[i] === quote) return i
  }
  return -1
}

function parseDotenv(text) {
  if (Buffer.byteLength(text, 'utf8') > DOTENV_MAX_BYTES) return { ok: false, error: '.env is larger than 64 KB' }
  if (text.includes('\0')) return { ok: false, error: '.env contains a NUL byte' }
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  const vars = {}
  const skippedLines = []
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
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
        rest = `${rest}\n${lines[j]}`
        close = closingQuote(rest, quote, startOfNext)
      }
      if (close === -1) {
        vars[name] = expand(raw.trim(), vars)
        continue
      }
      i = j
      const inner = rest.slice(0, close)
      vars[name] = quote === "'" ? inner : expand(unescapeDouble(inner), vars)
      continue
    }
    const hash = raw.search(/\s#/)
    vars[name] = expand((hash === -1 ? raw : raw.slice(0, hash)).trim(), vars)
  }
  if (Object.keys(vars).length > DOTENV_MAX_VARS) return { ok: false, error: `.env has more than ${DOTENV_MAX_VARS} variables` }
  return { ok: true, vars, skippedLines }
}

/** deploy.ts snapshotRepoDotenv — only for plans with a repoEnv service (node). */
function snapshotRepoDotenv(appDir, key) {
  const path = join(appDir, '.env')
  let st
  try {
    st = lstatSync(path)
  } catch {
    return null
  }
  if (st.isSymbolicLink() || !st.isFile()) die('.env must be a regular file (not a symlink)')
  if (st.size > DOTENV_MAX_BYTES) die('.env is larger than 64 KB')
  const parsed = parseDotenv(readFileSync(path, 'utf8'))
  if (!parsed.ok) die(parsed.error)
  if (parsed.skippedLines.length) info(`.env: skipped line(s) ${parsed.skippedLines.join(', ')} (not KEY=value)`)
  const count = Object.keys(parsed.vars).length
  if (count === 0) return null
  info(`Loaded ${count} variable(s) from .env into the release`)
  return encryptString(JSON.stringify(parsed.vars), key)
}

// ——— names.ts / resources.ts ———

function releaseId(now, commit) {
  const p = (n) => String(n).padStart(2, '0')
  const date = `${now.getUTCFullYear()}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}`
  const time = `${p(now.getUTCHours())}${p(now.getUTCMinutes())}${p(now.getUTCSeconds())}`
  const suffix = (commit || 'manual').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 7) || 'manual'
  return `${date}-${time}-${suffix}`
}

/** splitResources for a single undeclared service: it gets the whole site ceiling. */
function singleServiceLimits(slug) {
  const raw = readJson(join(STACK_ROOT, 'data', 'panel', 'site-resources', `${slug}.json`), {}) || {}
  const mem = Math.max(0, Math.floor(Number(raw.memoryMb) || 0))
  const cpu = Math.max(0, Number(raw.cpuLimit) || 0)
  if (mem > 0 && mem < 16) die('Site memory limit is below 16 MB — raise it in Resources')
  if (cpu > 0 && cpu < 0.01) die('Site CPU limit is below 0.01 — raise it in Resources')
  return { memoryMb: mem > 0 ? mem : null, cpus: cpu > 0 ? Math.floor(cpu * 100) / 100 : null }
}

function hasSyncRoutingScript(appDir) {
  const pkg = readJson(join(appDir, 'package.json'), null)
  return typeof pkg?.scripts?.['sync:dpanel-routing'] === 'string'
}

// ——— plan ———

function makePlan(domain, runtime, commitArg) {
  if (!DOMAIN_RE.test(domain)) die('invalid domain')
  if (runtime !== 'node' && runtime !== 'php') die('runtime must be node or php')
  const commit = /^[0-9a-f]{40}$/.test(commitArg || '') ? commitArg : null
  const slug = fileSlug(domain)
  const statePath = join(STACK_ROOT, 'data', 'panel', 'site-runtime', `${slug}.json`)
  const state = readJson(statePath, null)
  if (!state || typeof state !== 'object') die(`no runtime state for ${domain}`)
  if (state.runtime !== runtime) die(`runtime state of ${domain} is "${state.runtime}", expected "${runtime}"`)
  const ns = state.nameSlug
  if (!/^[a-z0-9][a-z0-9-]{0,17}$/.test(String(ns || ''))) die('invalid nameSlug in runtime state')

  const appDir = join(STACK_ROOT, 'apps', domain)
  const now = new Date()
  const release = releaseId(now, commit)
  if (!RELEASE_RE.test(release)) die('could not build a release id')
  const resources = singleServiceLimits(slug)
  const declared = { memoryMb: null, cpus: null }

  let service
  let hooks = { preSwitch: [], postDeploy: [] }
  if (runtime === 'node') {
    if (!existsSync(join(appDir, 'package.json'))) die('No package.json in apps/' + domain + ' — Node runtime needs a Nuxt app')
    service = {
      name: 'app',
      public: true,
      port: 3000,
      build: { context: appDir, dockerfile: join(STACK_ROOT, 'infra', 'docker', 'presets', 'node', 'Dockerfile'), target: null, args: {} },
      image: `dpsite/${ns}-app:${release}`,
      pull: false,
      command: null,
      envGroups: ['app'],
      repoEnv: true,
      environment: {
        HOST: '0.0.0.0',
        PORT: '3000',
        NITRO_HOST: '0.0.0.0',
        NITRO_PORT: '3000',
        NODE_ENV: 'production',
        DPANEL_SITE_DOMAIN: domain
      },
      resources,
      declared,
      volumes: [],
      networks: ['dpanel-api'],
      health: { path: null, timeout: 120 },
      containers: { blue: `dpsite-${ns}-app-blue`, green: `dpsite-${ns}-app-green` },
      bindAppDir: null
    }
    if (hasSyncRoutingScript(appDir)) {
      hooks = { preSwitch: [], postDeploy: [{ service: 'app', run: ['npm', 'run', 'sync:dpanel-routing'], timeout: 90 }] }
    }
  } else {
    const presetDir = join(STACK_ROOT, 'infra', 'docker', 'presets', 'php')
    service = {
      name: 'php',
      public: true,
      port: 9000,
      build: { context: presetDir, dockerfile: join(presetDir, 'Dockerfile'), target: null, args: {} },
      image: PHP_PRESET_IMAGE,
      pull: false,
      command: null,
      envGroups: [],
      repoEnv: false,
      environment: {},
      resources,
      declared,
      volumes: [],
      networks: [],
      health: { path: null, timeout: 60 },
      containers: { blue: `dpsite-${ns}-php`, green: `dpsite-${ns}-php` },
      bindAppDir: `/var/www/apps/${domain}`
    }
  }

  const key = secretsKey()
  const plan = {
    version: 1,
    domain,
    slug,
    nameSlug: ns,
    runtime,
    release,
    commit,
    tag: null,
    appDir,
    createdAt: now.toISOString(),
    services: [service],
    hooks,
    cron: [],
    static: null,
    dotenv: runtime === 'node' ? snapshotRepoDotenv(appDir, key) : null
  }

  // Empty env group "app" (deploy.ts ensureGroups) so the site page lists it.
  if (runtime === 'node') {
    const envDir = join(STACK_ROOT, 'data', 'panel', 'site-env', slug)
    if (!existsSync(join(envDir, 'app.env.enc')) && !existsSync(join(envDir, 'app.env'))) {
      mkdirSync(envDir, { recursive: true, mode: 0o700 })
      chmodSync(envDir, 0o700)
      writeAtomic(join(envDir, 'app.env.enc'), encryptString('{}', key), 0o600)
    }
  }

  writeAtomic(join(STACK_ROOT, 'data', 'panel', 'site-runtime', slug, 'plans', `${release}.json`), JSON.stringify(plan, null, 2) + '\n', 0o644)

  const color = runtime === 'php' ? 'blue' : state.activeColor === 'blue' ? 'green' : 'blue'
  const releases = Array.isArray(state.releases) ? state.releases : []
  for (const r of releases) {
    if (r.status === 'building' || r.status === 'starting') {
      r.status = 'failed'
      r.error = 'Interrupted (panel or VPS restarted during the deploy)'
    }
  }
  state.releases = releases.filter((r) => r.id !== release)
  state.releases.push({
    id: release,
    commit,
    tag: null,
    color,
    status: 'building',
    createdAt: now.toISOString(),
    images: { [service.name]: service.image },
    plan: `plans/${release}.json`
  })
  state.lastErrors = []
  state.updatedAt = now.toISOString()
  writeAtomic(statePath, JSON.stringify(state, null, 2) + '\n', 0o644)
  process.stdout.write(`${release}\n`)
}

const [cmd, ...args] = process.argv.slice(2)
try {
  if (cmd === 'plan' && (args.length === 2 || args.length === 3)) makePlan(args[0], args[1], args[2] || '')
  else die('usage: migrate-legacy.mjs plan <domain> <node|php> [commit]')
} catch (e) {
  die(e instanceof Error ? e.message : 'failed')
}
