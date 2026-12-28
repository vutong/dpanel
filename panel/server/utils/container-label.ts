import { containerSiteDomain } from './permissions'

/** Services of compose.yml, by the end of their container name. */
const STACK_SERVICES: Record<string, string> = {
  nuxt: 'Control panel',
  nginx: 'Nginx',
  mariadb: 'MariaDB',
  pma: 'phpMyAdmin',
  redis: 'Redis',
  'cache-collector': 'Background collector',
  scheduler: 'Cron scheduler'
}

/**
 * Names shown on the dashboard, by Docker name. The Docker names never change: deploy, rollback and
 * logs depend on them. Containers dpanel does not know keep their own name.
 *
 * A site is named by its domain; the service is added only when the site runs several of them
 * (blue + green of one service during a deploy count as one).
 */
export function containerLabels(
  names: string[],
  nsByDomain: Record<string, string>,
  project = 'dpanel'
): Map<string, string> {
  const siteOf = new Map<string, { domain: string; service: string }>()
  const services = new Map<string, Set<string>>()
  for (const name of names) {
    const domain = containerSiteDomain(name, nsByDomain)
    if (!domain) continue
    const service = name.slice(`dpsite-${nsByDomain[domain]}-`.length).replace(/-(blue|green)$/, '')
    siteOf.set(name, { domain, service })
    services.set(domain, (services.get(domain) ?? new Set()).add(service))
  }

  const label = (name: string): string => {
    // Short-lived helper of host_exec (infra/scripts/host-chroot.sh).
    if (name.startsWith('dpanel-host-task-')) return 'Host task'
    const site = siteOf.get(name)
    if (site) return services.get(site.domain)!.size > 1 ? `${site.domain} · ${site.service}` : site.domain
    const own = name.startsWith(`${project}-`) ? STACK_SERVICES[name.slice(project.length + 1)] : undefined
    return own ?? name
  }
  return new Map(names.map((name) => [name, label(name)]))
}
