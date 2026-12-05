import { getRuntimeInfo } from './runtimes'

/** User-facing label for a site runtime (data from utils/runtimes.ts). */
export function runtimeLabel(runtime: string | null | undefined): string {
  const info = getRuntimeInfo(runtime)
  if (info) return info.label
  return runtime || '—'
}
