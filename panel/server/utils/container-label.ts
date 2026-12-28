import { containerSiteDomain } from './permissions'

/** Services of compose.yml, by the end of their container name. */
const STACK_SERVICES: Record<string, string> = {
  nuxt: 'Control panel (dpanel)',
  nginx: 'Nginx (web server)',
  mariadb: 'MariaDB (database)',
  pma: 'phpMyAdmin',
  redis: 'Redis (cache)',
  'cache-collector': 'Background collector',
  scheduler: 'Cron scheduler'
}

/**
 * Name shown on the dashboard for a container. The Docker name itself never changes: deploy,
 * rollback and logs depend on it. Containers dpanel does not know keep their own name.
 */
export function containerLabel(name: string, nsByDomain: Record<string, string>, project = 'dpanel'): string {
  // Short-lived helper of host_exec (infra/scripts/host-chroot.sh).
  if (name.startsWith('dpanel-host-task-')) return 'Host task (temporary)'

  const domain = containerSiteDomain(name, nsByDomain)
  if (domain) {
    const service = name.slice(`dpsite-${nsByDomain[domain]}-`.length).replace(/-(blue|green)$/, '')
    return `${domain} · ${service === 'php' ? 'PHP' : service}`
  }
  const own = name.startsWith(`${project}-`) ? STACK_SERVICES[name.slice(project.length + 1)] : undefined
  return own ?? name
}
