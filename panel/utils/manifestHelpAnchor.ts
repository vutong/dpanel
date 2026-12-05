/**
 * Help anchor (/help/manifest#<id>) for a dpanel.yml error path such as
 * "services.web.port", "services.api.build.dockerfile", "cron[1].schedule" or "static.output".
 * Ids match utils/help/content.*.ts → manifest.sections[].id.
 */
const SERVICE_FIELD_ANCHORS: Record<string, string> = {
  build: 'services-build',
  image: 'services-image',
  port: 'services-port',
  public: 'services-port',
  health: 'health',
  command: 'services-command',
  entrypoint: 'services-command',
  env: 'services-env',
  env_groups: 'services-env',
  envGroups: 'services-env',
  resources: 'services-resources',
  memory: 'services-resources',
  cpus: 'services-resources',
  volumes: 'services-volumes',
  networks: 'services-networks'
}

const TOP_LEVEL_ANCHORS: Record<string, string> = {
  version: 'structure',
  runtime: 'structure',
  static: 'static',
  hooks: 'hooks',
  workers: 'workers',
  cron: 'cron'
}

export function manifestHelpAnchor(path: string | null | undefined): string {
  const parts = String(path || '')
    .replace(/\[\d+\]/g, '')
    .split('.')
    .filter(Boolean)
  const top = parts[0]
  if (!top) return 'structure'
  if (top === 'services') {
    const field = parts[2]
    return (field && SERVICE_FIELD_ANCHORS[field]) || 'services'
  }
  return TOP_LEVEL_ANCHORS[top] || 'structure'
}

export function manifestHelpLink(path: string | null | undefined): string {
  return `/help/manifest#${manifestHelpAnchor(path)}`
}
