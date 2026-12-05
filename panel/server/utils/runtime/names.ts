import { createHash } from 'node:crypto'
import type { Color } from './types'

/**
 * Naming (architecture.md §4). Pure functions — unit tested.
 *
 * Container `dpsite-<nameSlug>-<service>-<color>` must fit in 63 chars with a 31-char
 * service name and "green": 7 + slug + 1 + 31 + 1 + 5 ≤ 63 → slug ≤ 18.
 */
export const NAME_SLUG_MAX = 18
export const SERVICE_NAME_RE = /^[a-z][a-z0-9-]{0,30}$/
export const CONTAINER_NAME_MAX = 63

/** Same rule as site_slug (_helpers.sh) and domainSlug (stack.ts). */
export function fileSlug(domain: string): string {
  return domain.replace(/\./g, '-').replace(/[^a-zA-Z0-9-]/g, '')
}

/** Slug used in container / image / network names; long domains → prefix + 6-char hash. */
export function nameSlugFor(domain: string): string {
  const slug = fileSlug(domain.toLowerCase())
  if (slug.length <= NAME_SLUG_MAX) return slug
  const hash = createHash('sha1').update(domain.toLowerCase()).digest('hex').slice(0, 6)
  const prefix = slug.slice(0, NAME_SLUG_MAX - 7).replace(/-+$/, '')
  return `${prefix}-${hash}`
}

export function composeProjectName(nameSlug: string): string {
  return `dpsite-${nameSlug}`
}

export function containerName(nameSlug: string, service: string, color: Color): string {
  return `dpsite-${nameSlug}-${service}-${color}`
}

/** PHP preset: one container per site, no colors (implementation-plan.md giai đoạn 6). */
export function phpContainerName(nameSlug: string): string {
  return `dpsite-${nameSlug}-php`
}

export function imageRepo(nameSlug: string, service: string): string {
  return `dpsite/${nameSlug}-${service}`
}

export function localImageRef(nameSlug: string, service: string, release: string): string {
  return `${imageRepo(nameSlug, service)}:${release}`
}

export function releaseNetwork(nameSlug: string, color: Color): string {
  return `dpsite-${nameSlug}-${color}`
}

export function dbNetwork(nameSlug: string): string {
  return `dpsite-${nameSlug}-db`
}

export function otherColor(color: Color | null | undefined): Color {
  return color === 'blue' ? 'green' : 'blue'
}

/** Release id: YYYYMMDD-HHMMSS-<short commit or tag> (architecture.md §3.2). */
export function releaseId(now: Date, commitOrTag: string | null): string {
  const p = (n: number) => String(n).padStart(2, '0')
  const date = `${now.getUTCFullYear()}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}`
  const time = `${p(now.getUTCHours())}${p(now.getUTCMinutes())}${p(now.getUTCSeconds())}`
  const suffix = (commitOrTag || 'manual')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 7) || 'manual'
  return `${date}-${time}-${suffix}`
}

export const RELEASE_ID_RE = /^\d{8}-\d{6}-[a-z0-9]{1,7}$/
