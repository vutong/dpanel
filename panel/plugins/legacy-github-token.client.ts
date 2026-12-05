/**
 * Older panels could keep a GitHub token in localStorage ("Save token in this browser").
 * Deploys now use per-site deploy keys, so remove those tokens from the browser.
 */
const PREFIXES = ['dpanel-github-token:', 'dpanel-github-save-token:']

export default defineNuxtPlugin(() => {
  try {
    const stale: string[] = []
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i)
      if (key && PREFIXES.some((p) => key.startsWith(p))) stale.push(key)
    }
    for (const key of stale) localStorage.removeItem(key)
  } catch {
    /* storage blocked — nothing to clean */
  }
})
