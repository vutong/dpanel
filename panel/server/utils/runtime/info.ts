import { getSite } from '../sites'
import { isRuntimeId } from '../../../utils/runtimes'
import { listExistingGroups } from './env-groups'
import { readPendingDeploy, readPlan, readRuntimeSettings, readRuntimeState } from './state'
import type { Color, ManifestCron, ManifestError, ReleaseRecord, RuntimeId } from './types'

/**
 * Read-only view of a site's runtime for the site page (GET /api/websites/:domain/runtime).
 * Never returns env values, webhook secret or registry token — only whether they are set.
 */
export type RuntimeServiceView = {
  name: string
  public: boolean
  port: number | null
  image: string
  container: string | null
  envGroups: string[]
  memoryMb: number | null
  cpus: number | null
}

export type RuntimeView = {
  runtime: RuntimeId
  nameSlug: string
  activeRelease: string | null
  activeColor: Color | null
  activeUpstream: string | null
  releases: ReleaseRecord[]
  lastErrors: ManifestError[]
  services: RuntimeServiceView[]
  cron: ManifestCron[]
  envGroups: string[]
  settings: {
    allowInternalApi: boolean
    databaseAccess: boolean
    webhook: { hookId: string } | null
    registry: { server: string; username: string } | null
    deployKey: { publicKey: string; fingerprint: string; createdAt: string } | null
  }
  pending: { requestedAt: string; source: string } | null
}

export async function siteRuntimeId(domain: string): Promise<RuntimeId> {
  const site = await getSite(domain)
  if (!isRuntimeId(site.runtime)) {
    throw createError({ statusCode: 400, statusMessage: `Unknown runtime "${site.runtime}" — delete and recreate this site` })
  }
  return site.runtime
}

/** Containers of the active release (one per service). Empty when nothing is deployed. */
export async function activeContainers(domain: string): Promise<{ service: string; container: string }[]> {
  const runtime = await siteRuntimeId(domain)
  const state = await readRuntimeState(domain, runtime)
  if (!state.activeRelease || !state.activeColor) return []
  const plan = await readPlan(domain, state.activeRelease)
  if (!plan) return []
  const color = state.activeColor
  return plan.services.map((s) => ({ service: s.name, container: s.containers[color] }))
}

export async function readRuntimeView(domain: string): Promise<RuntimeView> {
  const runtime = await siteRuntimeId(domain)
  const [state, settings, groups, pending] = await Promise.all([
    readRuntimeState(domain, runtime),
    readRuntimeSettings(domain),
    listExistingGroups(domain),
    readPendingDeploy(domain)
  ])
  const plan = state.activeRelease ? await readPlan(domain, state.activeRelease) : null
  const color = state.activeColor
  const services: RuntimeServiceView[] = (plan?.services ?? []).map((s) => ({
    name: s.name,
    public: s.public,
    port: s.port,
    image: s.image,
    container: color ? s.containers[color] : null,
    envGroups: s.envGroups,
    memoryMb: s.resources.memoryMb,
    cpus: s.resources.cpus
  }))
  const releases = [...state.releases].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  return {
    runtime,
    nameSlug: state.nameSlug,
    activeRelease: state.activeRelease,
    activeColor: state.activeColor,
    activeUpstream: state.activeUpstream,
    releases,
    lastErrors: state.lastErrors,
    services,
    cron: plan?.cron ?? [],
    envGroups: groups,
    settings: {
      allowInternalApi: settings.allowInternalApi,
      databaseAccess: settings.databaseAccess,
      webhook: settings.webhook ? { hookId: settings.webhook.hookId } : null,
      registry: settings.registry ? { server: settings.registry.server, username: settings.registry.username } : null,
      deployKey: settings.deployKey
        ? { publicKey: settings.deployKey.publicKey, fingerprint: settings.deployKey.fingerprint, createdAt: settings.deployKey.createdAt }
        : null
    },
    pending: pending ? { requestedAt: pending.requestedAt, source: pending.source } : null
  }
}
