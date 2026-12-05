/**
 * Single source of truth for site runtimes (docs/runtimes/help-menu.md §4).
 * Pure data — imported by pages/components (auto-import) and by server code (relative import).
 *
 * Rule: a runtime may only be `available: true` when its Help content exists in
 * utils/help/content.en.ts and content.vi.ts (help-menu.md §7).
 */
export const RUNTIME_IDS = ['node', 'php', 'docker', 'compose', 'image', 'static'] as const

export type RuntimeId = (typeof RUNTIME_IDS)[number]

export type RuntimeInfo = {
  id: RuntimeId
  /** Short label (badges, tables). */
  label: string
  /** Longer label for the Create website select. */
  selectLabel: string
  /** Global CSS class in assets/css/main.css. */
  badgeClass: string
  available: boolean
  /** Runtime reads dpanel.yml from the repo (node/php use presets). */
  usesManifest: boolean
  /** Runs containers (static does not). */
  hasContainers: boolean
}

export const RUNTIMES: readonly RuntimeInfo[] = [
  {
    id: 'node',
    label: 'Node',
    selectLabel: 'Node (Nuxt / Nitro)',
    badgeClass: 'badge-node',
    available: true,
    usesManifest: false,
    hasContainers: true
  },
  {
    id: 'php',
    label: 'PHP',
    selectLabel: 'PHP (Laravel / WordPress)',
    badgeClass: 'badge-php',
    available: true,
    usesManifest: false,
    hasContainers: true
  },
  {
    id: 'docker',
    label: 'Docker',
    selectLabel: 'Docker (one service, any language)',
    badgeClass: 'badge-docker',
    available: true,
    usesManifest: true,
    hasContainers: true
  },
  {
    id: 'compose',
    label: 'Compose',
    selectLabel: 'Compose (several services)',
    badgeClass: 'badge-compose',
    available: true,
    usesManifest: true,
    hasContainers: true
  },
  {
    id: 'image',
    label: 'Image',
    selectLabel: 'Image (built by CI)',
    badgeClass: 'badge-image',
    available: true,
    usesManifest: true,
    hasContainers: true
  },
  {
    id: 'static',
    label: 'Static',
    selectLabel: 'Static (HTML / SPA)',
    badgeClass: 'badge-static',
    available: true,
    usesManifest: true,
    hasContainers: false
  }
]

export function isRuntimeId(value: unknown): value is RuntimeId {
  return typeof value === 'string' && (RUNTIME_IDS as readonly string[]).includes(value)
}

export function getRuntimeInfo(id: string | null | undefined): RuntimeInfo | undefined {
  const r = (id || '').trim().toLowerCase()
  return RUNTIMES.find((x) => x.id === r)
}

export function availableRuntimes(): RuntimeInfo[] {
  return RUNTIMES.filter((r) => r.available)
}

/** Badge class for a runtime id; unknown runtimes get the neutral badge. */
export function runtimeBadgeClass(id: string | null | undefined): string {
  const info = getRuntimeInfo(id)
  return info ? `badge ${info.badgeClass}` : 'badge'
}
