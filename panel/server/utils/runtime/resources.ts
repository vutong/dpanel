/**
 * Split site resource ceilings (data/panel/site-resources/<slug>.json) between services
 * (isolation.md §5, D10). Applied when the plan is made, and again (from PlanService.declared)
 * when the site ceiling changes or before a rollback — see refreshPlanLimits in deploy.ts.
 *
 * - Ceiling 0 = unlimited: declared values are kept, undeclared services get no limit.
 * - Declared values must fit in the ceiling (else error).
 * - Undeclared services share the remaining amount equally.
 */
export type ServiceResources = { name: string; memoryMb: number | null; cpus: number | null }
export type SiteCeiling = { memoryMb: number; cpuLimit: number }

export type SplitResult = {
  limits: Record<string, { memoryMb: number | null; cpus: number | null }>
  errors: { path: string; message: string }[]
}

const MIN_MEMORY_MB = 16
const MIN_CPUS = 0.01

function splitOne(
  services: ServiceResources[],
  pick: (s: ServiceResources) => number | null,
  ceiling: number,
  label: 'memory' | 'cpus',
  errors: SplitResult['errors']
): Record<string, number | null> {
  const out: Record<string, number | null> = {}
  const declared = services.filter((s) => pick(s) !== null)
  const rest = services.filter((s) => pick(s) === null)
  for (const s of declared) out[s.name] = pick(s)
  if (ceiling <= 0) {
    for (const s of rest) out[s.name] = null
    return out
  }
  const used = declared.reduce((sum, s) => sum + (pick(s) || 0), 0)
  if (used > ceiling + 1e-9) {
    errors.push({
      path: 'services',
      message: `resources.${label} of all services (${round(used, label)}) exceeds the site limit (${round(ceiling, label)})`
    })
    return out
  }
  if (rest.length === 0) return out
  const share = (ceiling - used) / rest.length
  const min = label === 'memory' ? MIN_MEMORY_MB : MIN_CPUS
  if (share < min) {
    errors.push({
      path: 'services',
      message: `Not enough ${label} left for services without resources.${label} (site limit ${round(ceiling, label)})`
    })
    return out
  }
  for (const s of rest) out[s.name] = label === 'memory' ? Math.floor(share) : Math.floor(share * 100) / 100
  return out
}

function round(n: number, label: 'memory' | 'cpus'): string {
  return label === 'memory' ? `${Math.round(n)}m` : String(Math.round(n * 100) / 100)
}

export function splitResources(services: ServiceResources[], ceiling: SiteCeiling): SplitResult {
  const errors: SplitResult['errors'] = []
  const mem = splitOne(services, (s) => s.memoryMb, ceiling.memoryMb, 'memory', errors)
  const cpu = splitOne(services, (s) => s.cpus, ceiling.cpuLimit, 'cpus', errors)
  const limits: SplitResult['limits'] = {}
  for (const s of services) limits[s.name] = { memoryMb: mem[s.name] ?? null, cpus: cpu[s.name] ?? null }
  return { limits, errors }
}
