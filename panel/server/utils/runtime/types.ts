import type { RuntimeId } from '../../../utils/runtimes'

export type { RuntimeId }

/** Runtimes that read dpanel.yml (node/php use presets — implementation-plan.md giai đoạn 6). */
export type ManifestRuntime = 'docker' | 'compose' | 'image' | 'static'

export type Color = 'blue' | 'green'

/** PHP document root relative to apps/<domain>/ (shell scripts accept only these two values). */
export type PhpDocRoot = 'public' | '.'

/** One validation error (manifest.md §7). */
export type ManifestError = {
  path: string
  message: string
}

// ——— Validated manifest (dpanel.yml), all defaults applied ———

export type ManifestBuild = {
  /** Relative to repo root, normalized (no leading ./). '.' = root. */
  context: string
  dockerfile: string
  target: string | null
  args: Record<string, string>
}

export type ManifestService = {
  name: string
  build: ManifestBuild | null
  /** runtime image: registry/owner/name (no tag). */
  image: string | null
  port: number | null
  public: boolean
  health: { path: string | null; timeout: number }
  command: string[] | null
  env: string[]
  resources: { memoryMb: number | null; cpus: number | null }
  volumes: { name: string; target: string }[]
  networks: 'dpanel-api'[]
}

export type ManifestHook = {
  service: string
  run: string[]
  timeout: number
}

export type ManifestCron = {
  name: string
  schedule: string
  service: string
  run: string[]
  timeout: number
}

export type ManifestStatic = {
  build: string | null
  output: string
  spa: boolean
}

export type Manifest = {
  version: 1
  runtime: ManifestRuntime
  services: ManifestService[]
  static: ManifestStatic | null
  hooks: { preSwitch: ManifestHook[]; postDeploy: ManifestHook[] }
  cron: ManifestCron[]
}

// ——— Plan (data/panel/site-runtime/<slug>/plans/<release>.json) — read by shell scripts ———

export type PlanService = {
  name: string
  public: boolean
  port: number | null
  /** Absolute paths, checked to stay inside apps/<domain>/ (or preset dir). */
  build: { context: string; dockerfile: string; target: string | null; args: Record<string, string> } | null
  /** Full image reference used to run this service (local tag or registry:tag). */
  image: string
  /** true → docker pull (runtime image / php preset is built instead). */
  pull: boolean
  command: string[] | null
  envGroups: string[]
  /**
   * Built from the repo → gets the repo `.env` snapshot (`Plan.dotenv`) when the container starts,
   * below env groups and `environment`. Missing in plans written before isolation.md §4.1 → false.
   */
  repoEnv?: boolean
  /** Fixed environment from presets only (never from dpanel.yml). */
  environment: Record<string, string>
  resources: { memoryMb: number | null; cpus: number | null }
  /** Values written in dpanel.yml (null = share of the site ceiling); used to split again when the ceiling changes. */
  declared: { memoryMb: number | null; cpus: number | null }
  volumes: { name: string; target: string }[]
  networks: 'dpanel-api'[]
  health: { path: string | null; timeout: number }
  containers: Record<Color, string>
  /** PHP preset: bind-mount apps/<domain> at this path. */
  bindAppDir: string | null
}

export type Plan = {
  version: 1
  domain: string
  /** File slug (data paths). */
  slug: string
  /** Name slug (containers, images, networks) — may be shortened + hash. */
  nameSlug: string
  runtime: RuntimeId
  release: string
  commit: string | null
  /** Image runtime only. */
  tag: string | null
  appDir: string
  services: PlanService[]
  hooks: { preSwitch: ManifestHook[]; postDeploy: ManifestHook[] }
  cron: ManifestCron[]
  static: { build: string | null; output: string; spa: boolean } | null
  /**
   * PHP only: nginx document root inside apps/<domain>/ — 'public' when the repo has public/,
   * '.' (repository root) otherwise. Missing in plans written before this field → 'public'.
   */
  phpDocRoot?: PhpDocRoot
  /**
   * Repo `.env` of this release's commit: secret envelope (secrets.ts) of JSON { NAME: value }.
   * null when the repo has none or no service has `repoEnv`. Read by site-secrets.mjs compose-env.
   */
  dotenv?: string | null
  createdAt: string
}

// ——— Runtime state (data/panel/site-runtime/<slug>.json) ———

export type ReleaseStatus = 'building' | 'starting' | 'active' | 'previous' | 'failed'

export type ReleaseRecord = {
  id: string
  commit: string | null
  tag: string | null
  color: Color
  status: ReleaseStatus
  createdAt: string
  images: Record<string, string>
  /** Relative to data/panel/site-runtime/<slug>/ */
  plan: string
  error?: string
}

export type RuntimeState = {
  version: 1
  runtime: RuntimeId
  nameSlug: string
  activeRelease: string | null
  activeColor: Color | null
  /** host:port nginx proxies to (container runtimes). */
  activeUpstream: string | null
  /** Absolute path seen by nginx (static runtime). */
  activeStaticRoot: string | null
  activeStaticSpa: boolean
  /** PHP only: document root of the active release (Plan.phpDocRoot). Missing → 'public'. */
  activeDocRoot?: PhpDocRoot
  releases: ReleaseRecord[]
  lastErrors: ManifestError[]
  updatedAt: string
}

/** data/panel/site-runtime/<slug>/settings.json — admin toggles + encrypted secrets. */
export type RuntimeSettings = {
  allowInternalApi: boolean
  databaseAccess: boolean
  webhook: { hookId: string; secret: string } | null
  registry: { server: string; username: string; token: string } | null
  /** Read-only SSH deploy key for the GitHub repo (deploy.md §1). privateKey is encrypted. */
  deployKey: DeployKeyRecord | null
}

export type DeployKeyRecord = {
  publicKey: string
  privateKey: string
  fingerprint: string
  createdAt: string
}

/** data/panel/site-runtime/<slug>/pending.json — one queued deploy request (deploy.md §4). */
export type PendingDeploy = {
  ref: string | null
  tag: string | null
  source: DeploySource
  requestedAt: string
}

export type DeploySource = 'panel' | 'webhook' | 'api'
