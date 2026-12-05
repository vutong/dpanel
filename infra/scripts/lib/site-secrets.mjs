#!/usr/bin/env node
// Secret helper for infra/scripts (isolation.md §4). Same envelope as
// panel/server/utils/runtime/secrets.ts — keep both in sync.
//
//   compose-env <domain> <release> <color> <out.json>   compose override: repo .env snapshot + env groups (0600)
//   registry-token <domain>                             print the registry token (pipe to docker login)
//   deploy-key <domain> <out>                           write the site's SSH deploy private key (0600)
//   migrate                                             encrypt plain data/panel/site-env/*/*.env
//
// Never prints env values except registry-token (stdout, meant for a pipe).
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const STACK_ROOT = process.env.STACK_ROOT || '/opt/stack'
const DOMAIN_RE = /^[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?$/
const RELEASE_RE = /^\d{8}-\d{6}-[a-z0-9]{1,7}$/
const GROUP_RE = /^[a-z][a-z0-9-]{0,30}$/
const ENV_NAME_RE = /^[A-Z_][A-Z0-9_]*$/
// Repo .env keeps dotenv names as written (lowercase allowed) — same as panel dotenv.ts.
const DOTENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

function die(msg) {
  process.stderr.write(`[dpanel] ERROR: ${msg}\n`)
  process.exit(1)
}

function fileSlug(domain) {
  return domain.replace(/\./g, '-').replace(/[^a-zA-Z0-9-]/g, '')
}

/** DPANEL_SECRETS_KEY from the environment, else from <stack>/.env (scripts run over SSH). */
function secretsKey() {
  let raw = process.env.DPANEL_SECRETS_KEY || ''
  if (!raw) {
    try {
      const text = readFileSync(join(STACK_ROOT, '.env'), 'utf8')
      const m = /^DPANEL_SECRETS_KEY=(.*)$/m.exec(text)
      if (m) raw = m[1].trim().replace(/^["']|["']$/g, '')
    } catch {
      /* no .env */
    }
  }
  const key = Buffer.from(raw.trim(), 'base64')
  if (key.length !== 32) die('DPANEL_SECRETS_KEY missing or not 32 bytes — run: sudo dpanel update')
  return key
}

function encrypt(plain, key) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return JSON.stringify({ v: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') })
}

function decrypt(envelope, key) {
  const p = JSON.parse(envelope)
  if (p.v !== 1 || !p.iv || !p.tag || typeof p.data !== 'string') throw new Error('Unknown secret format')
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(p.iv, 'base64'))
  d.setAuthTag(Buffer.from(p.tag, 'base64'))
  return Buffer.concat([d.update(Buffer.from(p.data, 'base64')), d.final()]).toString('utf8')
}

function envDir(domain) {
  return join(STACK_ROOT, 'data', 'panel', 'site-env', fileSlug(domain))
}

/** Same rules as parseEnvText (env-format.ts) for old plain files. */
function parsePlain(text) {
  const vars = {}
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq < 0) continue
    const name = line.slice(0, eq).trim().replace(/^export\s+/, '')
    if (!ENV_NAME_RE.test(name)) continue
    let value = line.slice(eq + 1).trim()
    if (value.length >= 2 && ((value[0] === '"' && value.endsWith('"')) || (value[0] === "'" && value.endsWith("'")))) {
      value = value.slice(1, -1)
    }
    vars[name] = value
  }
  return vars
}

function readGroup(domain, group, key) {
  const dir = envDir(domain)
  const enc = join(dir, `${group}.env.enc`)
  if (existsSync(enc)) {
    const parsed = JSON.parse(decrypt(readFileSync(enc, 'utf8'), key))
    const out = {}
    for (const [k, v] of Object.entries(parsed)) if (ENV_NAME_RE.test(k) && typeof v === 'string') out[k] = v
    return out
  }
  const plain = join(dir, `${group}.env`)
  if (existsSync(plain)) return parsePlain(readFileSync(plain, 'utf8'))
  return {}
}

function writeAtomic(path, text, mode) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, text, { mode })
  chmodSync(tmp, mode)
  renameSync(tmp, path)
}

/** Repo .env snapshot stored in the plan by the panel (deploy.ts snapshotRepoDotenv). */
function readDotenvSnapshot(envelope, key) {
  const parsed = JSON.parse(decrypt(envelope, key))
  const out = {}
  for (const [k, v] of Object.entries(parsed)) if (DOTENV_NAME_RE.test(k) && typeof v === 'string') out[k] = v
  return out
}

function composeEnv(domain, release, colorArg, out) {
  if (!DOMAIN_RE.test(domain) || !RELEASE_RE.test(release)) die('invalid domain or release')
  const planFile = join(STACK_ROOT, 'data', 'panel', 'site-runtime', fileSlug(domain), 'plans', `${release}.json`)
  const plan = JSON.parse(readFileSync(planFile, 'utf8'))
  const color = plan.runtime === 'php' ? 'blue' : colorArg
  if (color !== 'blue' && color !== 'green') die('invalid color')
  const services = {}
  const groupsUsed = (plan.services || []).flatMap((s) => s.envGroups || [])
  const usesDotenv = typeof plan.dotenv === 'string' && (plan.services || []).some((s) => s.repoEnv === true)
  const key = groupsUsed.length || usesDotenv ? secretsKey() : null
  const dotenv = usesDotenv ? readDotenvSnapshot(plan.dotenv, key) : {}
  for (const s of plan.services || []) {
    // Order (isolation.md §4.1): repo .env < env groups < preset environment — like dotenv,
    // where variables set by the host win over the file.
    const env = s.repoEnv === true ? { ...dotenv } : {}
    for (const g of s.envGroups || []) {
      if (!GROUP_RE.test(g)) die('invalid group name in plan')
      Object.assign(env, readGroup(domain, g, key))
    }
    // Preset environment wins over groups for the fixed keys (HOST, PORT…).
    for (const [k, v] of Object.entries(s.environment || {})) env[k] = String(v)
    const escaped = {}
    for (const [k, v] of Object.entries(env)) escaped[k] = v.replace(/\$/g, '$$$$')
    services[`${s.name}-${color}`] = { environment: escaped }
  }
  writeAtomic(out, JSON.stringify({ services }), 0o600)
  const names = Object.values(services).reduce((n, s) => n + Object.keys(s.environment).length, 0)
  process.stdout.write(`${names}\n`)
}

function registryToken(domain) {
  if (!DOMAIN_RE.test(domain)) die('invalid domain')
  const path = join(STACK_ROOT, 'data', 'panel', 'site-runtime', fileSlug(domain), 'settings.json')
  const settings = JSON.parse(readFileSync(path, 'utf8'))
  if (!settings.registry || !settings.registry.token) die('no registry token for this site')
  process.stdout.write(decrypt(settings.registry.token, secretsKey()))
}

function deployKey(domain, out) {
  if (!DOMAIN_RE.test(domain)) die('invalid domain')
  const path = join(STACK_ROOT, 'data', 'panel', 'site-runtime', fileSlug(domain), 'settings.json')
  let settings = {}
  try {
    settings = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    die('no deploy key for this site')
  }
  if (!settings.deployKey || !settings.deployKey.privateKey) die('no deploy key for this site')
  let pem = decrypt(settings.deployKey.privateKey, secretsKey())
  if (!pem.endsWith('\n')) pem += '\n'
  writeAtomic(out, pem, 0o600)
}

function migrate() {
  const root = join(STACK_ROOT, 'data', 'panel', 'site-env')
  if (!existsSync(root)) {
    process.stdout.write('0\n')
    return
  }
  let key = null
  let converted = 0
  for (const slug of readdirSync(root)) {
    const dir = join(root, slug)
    let names = []
    try {
      names = readdirSync(dir)
    } catch {
      continue
    }
    for (const n of names) {
      const m = /^([a-z][a-z0-9-]{0,30})\.env$/.exec(n)
      if (!m) continue
      key = key || secretsKey()
      const vars = parsePlain(readFileSync(join(dir, n), 'utf8'))
      writeAtomic(join(dir, `${m[1]}.env.enc`), encrypt(JSON.stringify(vars), key), 0o600)
      rmSync(join(dir, n), { force: true })
      converted += 1
    }
  }
  process.stdout.write(`${converted}\n`)
}

const [cmd, ...args] = process.argv.slice(2)
try {
  if (cmd === 'compose-env' && args.length === 4) composeEnv(args[0], args[1], args[2], args[3])
  else if (cmd === 'registry-token' && args.length === 1) registryToken(args[0])
  else if (cmd === 'deploy-key' && args.length === 2) deployKey(args[0], args[1])
  else if (cmd === 'migrate') migrate()
  else die('usage: site-secrets.mjs compose-env <domain> <release> <color> <out> | registry-token <domain> | deploy-key <domain> <out> | migrate')
} catch (e) {
  die(e instanceof Error ? e.message : 'failed')
}
