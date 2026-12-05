import type { RuntimeId } from './types'

/**
 * Auto-detect a runtime when the repo has no dpanel.yml (manifest.md §6). Pure: the caller passes
 * the files it found. The result is only a suggestion shown on the Create form.
 */
export type DetectInput = {
  hasManifest: boolean
  manifestRuntime: string | null
  dockerfile: string | null
  packageJson: string | null
  hasComposerJson: boolean
  hasIndexPhp: boolean
  hasPublicIndexPhp: boolean
  hasIndexHtml: boolean
}

export type DetectResult = {
  runtime: RuntimeId | null
  port: number | null
  /** i18n-free reason code for the UI. */
  reason: 'manifest' | 'dockerfile' | 'nuxt' | 'next' | 'php' | 'static' | 'none'
}

/** First EXPOSE port in a Dockerfile, or null. */
export function firstExposePort(dockerfile: string): number | null {
  for (const raw of dockerfile.split(/\r?\n/)) {
    const m = /^\s*EXPOSE\s+(\d{1,5})(?:\/tcp)?\b/i.exec(raw)
    if (m) {
      const n = Number(m[1])
      if (n >= 1 && n <= 65535) return n
    }
  }
  return null
}

function deps(pkg: string | null): Record<string, unknown> {
  if (!pkg) return {}
  try {
    const p = JSON.parse(pkg) as { dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> }
    return { ...(p.devDependencies || {}), ...(p.dependencies || {}) }
  } catch {
    return {}
  }
}

export function detectRuntime(input: DetectInput): DetectResult {
  if (input.hasManifest && input.manifestRuntime) {
    const r = input.manifestRuntime
    if (r === 'docker' || r === 'compose' || r === 'image' || r === 'static') {
      return { runtime: r, port: null, reason: 'manifest' }
    }
  }
  if (input.dockerfile !== null) {
    return { runtime: 'docker', port: firstExposePort(input.dockerfile), reason: 'dockerfile' }
  }
  const d = deps(input.packageJson)
  if ('nuxt' in d) return { runtime: 'node', port: 3000, reason: 'nuxt' }
  if ('next' in d) return { runtime: 'docker', port: 3000, reason: 'next' }
  if (input.hasComposerJson || input.hasIndexPhp || input.hasPublicIndexPhp) {
    return { runtime: 'php', port: null, reason: 'php' }
  }
  if (input.hasIndexHtml) return { runtime: 'static', port: null, reason: 'static' }
  return { runtime: null, port: null, reason: 'none' }
}
