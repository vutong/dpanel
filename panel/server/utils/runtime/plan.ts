import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { join, relative, sep, isAbsolute } from 'node:path'
import { containerName, localImageRef, phpContainerName } from './names'
import { splitResources, type SiteCeiling } from './resources'
import type { CheckPath, PathCheck } from './manifest'
import type { Manifest, ManifestError, PhpDocRoot, Plan, PlanService, RuntimeId } from './types'

/**
 * Turn a validated manifest (or a node/php preset) into a deploy plan.
 * The plan is the only thing shell scripts read (architecture.md §6) — every path is absolute
 * and already checked to stay inside apps/<domain>/.
 */

export const PHP_PRESET_IMAGE = 'dpanel/php-preset:8.3'
/** nginx and the PHP container both see the site at this path. */
export function phpAppMountPath(domain: string): string {
  return `/var/www/apps/${domain}`
}

/** realpath-based checker: is `rel` inside `appDir` (symlinks resolved)? Like resolveJailPath. */
export function makeRepoPathChecker(appDir: string): CheckPath {
  let root: string
  try {
    root = realpathSync(appDir)
  } catch {
    return () => 'missing'
  }
  return (rel: string): PathCheck => {
    const abs = join(root, rel)
    if (!existsSync(abs)) {
      // Dangling symlink → lstat succeeds but exists fails.
      try {
        lstatSync(abs)
        return 'outside'
      } catch {
        return 'missing'
      }
    }
    let real: string
    try {
      real = realpathSync(abs)
    } catch {
      return 'missing'
    }
    const r = relative(root, real)
    if (r === '..' || r.startsWith(`..${sep}`) || isAbsolute(r)) return 'outside'
    try {
      return statSync(real).isDirectory() ? 'dir' : 'file'
    } catch {
      return 'missing'
    }
  }
}

export type PlanInput = {
  domain: string
  slug: string
  nameSlug: string
  stackRoot: string
  appDir: string
  release: string
  commit: string | null
  tag: string | null
  ceiling: SiteCeiling
  now: Date
}

type PlanResult = { ok: true; plan: Plan } | { ok: false; errors: ManifestError[] }

function bothColors(nameSlug: string, service: string): PlanService['containers'] {
  return {
    blue: containerName(nameSlug, service, 'blue'),
    green: containerName(nameSlug, service, 'green')
  }
}

function basePlan(input: PlanInput, runtime: RuntimeId): Omit<Plan, 'services' | 'hooks' | 'cron' | 'static'> {
  return {
    version: 1,
    domain: input.domain,
    slug: input.slug,
    nameSlug: input.nameSlug,
    runtime,
    release: input.release,
    commit: input.commit,
    tag: input.tag,
    appDir: input.appDir,
    createdAt: input.now.toISOString()
  }
}

export function planFromManifest(manifest: Manifest, input: PlanInput): PlanResult {
  if (manifest.runtime === 'static') {
    const st = manifest.static ?? { build: null, output: '.', spa: false }
    return {
      ok: true,
      plan: {
        ...basePlan(input, 'static'),
        services: [],
        hooks: { preSwitch: [], postDeploy: [] },
        cron: [],
        static: { build: st.build, output: join(input.appDir, st.output), spa: st.spa }
      }
    }
  }
  if (manifest.runtime === 'image' && !input.tag) {
    return { ok: false, errors: [{ path: 'tag', message: 'runtime image needs a tag (deploy request {"tag": "..."})' }] }
  }
  const split = splitResources(
    manifest.services.map((s) => ({ name: s.name, memoryMb: s.resources.memoryMb, cpus: s.resources.cpus })),
    input.ceiling
  )
  if (split.errors.length) return { ok: false, errors: split.errors }

  const services: PlanService[] = manifest.services.map((s) => ({
    name: s.name,
    public: s.public,
    port: s.port,
    build: s.build
      ? {
          context: join(input.appDir, s.build.context),
          dockerfile: join(input.appDir, s.build.dockerfile),
          target: s.build.target,
          args: s.build.args
        }
      : null,
    image:
      manifest.runtime === 'image' && s.image
        ? `${s.image}:${input.tag}`
        : localImageRef(input.nameSlug, s.name, input.release),
    pull: manifest.runtime === 'image',
    command: s.command,
    envGroups: s.env,
    // Built from this repo (not a registry image) → the repo .env applies, like a local run.
    repoEnv: manifest.runtime !== 'image' && s.build !== null,
    environment: {},
    resources: split.limits[s.name] ?? { memoryMb: null, cpus: null },
    declared: { memoryMb: s.resources.memoryMb, cpus: s.resources.cpus },
    volumes: s.volumes,
    networks: s.networks,
    health: s.health,
    containers: bothColors(input.nameSlug, s.name),
    bindAppDir: null
  }))
  return {
    ok: true,
    plan: {
      ...basePlan(input, manifest.runtime),
      services,
      hooks: manifest.hooks,
      cron: manifest.cron,
      static: null
    }
  }
}

/** Does the repo's package.json define `sync:dpanel-routing`? (hub multi-store, agents.md) */
export function hasSyncRoutingScript(appDir: string): boolean {
  try {
    const pkg = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8')) as {
      scripts?: Record<string, unknown>
    }
    return typeof pkg.scripts?.['sync:dpanel-routing'] === 'string'
  } catch {
    return false
  }
}

/** Node preset (giai đoạn 6): Dockerfile from infra/docker/presets/node, port 3000, env group `app`. */
export function nodePresetPlan(input: PlanInput): PlanResult {
  const dockerfile = join(input.stackRoot, 'infra', 'docker', 'presets', 'node', 'Dockerfile')
  if (!existsSync(join(input.appDir, 'package.json'))) {
    return { ok: false, errors: [{ path: '', message: 'No package.json at the repo root — Node runtime needs a Nuxt app' }] }
  }
  const split = splitResources([{ name: 'app', memoryMb: null, cpus: null }], input.ceiling)
  const sync = hasSyncRoutingScript(input.appDir)
  return {
    ok: true,
    plan: {
      ...basePlan(input, 'node'),
      services: [
        {
          name: 'app',
          public: true,
          port: 3000,
          build: { context: input.appDir, dockerfile, target: null, args: {} },
          image: localImageRef(input.nameSlug, 'app', input.release),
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
            DPANEL_SITE_DOMAIN: input.domain
          },
          resources: split.limits.app ?? { memoryMb: null, cpus: null },
          declared: { memoryMb: null, cpus: null },
          volumes: [],
          networks: ['dpanel-api'],
          health: { path: null, timeout: 120 },
          containers: bothColors(input.nameSlug, 'app'),
          bindAppDir: null
        }
      ],
      hooks: {
        preSwitch: [],
        postDeploy: sync ? [{ service: 'app', run: ['npm', 'run', 'sync:dpanel-routing'], timeout: 90 }] : []
      },
      cron: [],
      static: null
    }
  }
}

/**
 * PHP preset (giai đoạn 6, D7): one php-fpm container per site, app folder bind-mounted.
 * Document root: public/ when the repo has it (Laravel, Symfony), else the repository root
 * (WordPress, plain PHP) — the repo never has to be reorganised for dpanel.
 */
export function phpPresetPlan(input: PlanInput): PlanResult {
  const check = makeRepoPathChecker(input.appDir)
  const pub = check('public')
  if (pub === 'outside') {
    return { ok: false, errors: [{ path: 'public/', message: 'public/ is a link to a path outside the repository' }] }
  }
  // An empty public/ (made by site-create for upload-only sites) must not hide index.php at the root.
  const pubHasIndex = check('public/index.php') === 'file' || check('public/index.html') === 'file'
  const rootHasIndex = check('index.php') === 'file'
  const phpDocRoot: PhpDocRoot = pub === 'dir' && (pubHasIndex || !rootHasIndex) ? 'public' : '.'
  const presetDir = join(input.stackRoot, 'infra', 'docker', 'presets', 'php')
  const split = splitResources([{ name: 'php', memoryMb: null, cpus: null }], input.ceiling)
  const name = phpContainerName(input.nameSlug)
  return {
    ok: true,
    plan: {
      ...basePlan(input, 'php'),
      services: [
        {
          name: 'php',
          public: true,
          port: 9000,
          build: { context: presetDir, dockerfile: join(presetDir, 'Dockerfile'), target: null, args: {} },
          image: PHP_PRESET_IMAGE,
          pull: false,
          command: null,
          envGroups: [],
          // The app reads its own .env from the bind-mounted folder (Laravel, WordPress).
          repoEnv: false,
          environment: {},
          resources: split.limits.php ?? { memoryMb: null, cpus: null },
          declared: { memoryMb: null, cpus: null },
          volumes: [],
          networks: [],
          health: { path: null, timeout: 60 },
          containers: { blue: name, green: name },
          bindAppDir: phpAppMountPath(input.domain)
        }
      ],
      hooks: { preSwitch: [], postDeploy: [] },
      cron: [],
      static: null,
      phpDocRoot
    }
  }
}
