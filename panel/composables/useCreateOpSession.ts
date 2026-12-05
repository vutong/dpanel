const CREATE_OP_SESSION_KEY = 'dpanel:create-op'

/** First deploy started from the Create page — survives F5 so the log stream can resume. */
export type CreateOpSession = {
  domain: string
  op: 'deploy'
  runtime: string
}

export function useCreateOpSession() {
  function save(session: CreateOpSession) {
    if (!import.meta.client) return
    try {
      sessionStorage.setItem(CREATE_OP_SESSION_KEY, JSON.stringify(session))
    } catch {
      /* ignore quota / private mode */
    }
  }

  function load(): CreateOpSession | null {
    if (!import.meta.client) return null
    try {
      const raw = sessionStorage.getItem(CREATE_OP_SESSION_KEY)
      if (!raw) return null
      const parsed = JSON.parse(raw) as Partial<CreateOpSession>
      const domain = String(parsed.domain || '')
        .trim()
        .toLowerCase()
      if (!domain) return null
      return { domain, op: 'deploy', runtime: String(parsed.runtime || '') }
    } catch {
      return null
    }
  }

  function clear() {
    if (!import.meta.client) return
    try {
      sessionStorage.removeItem(CREATE_OP_SESSION_KEY)
    } catch {
      /* ignore */
    }
  }

  return { save, load, clear }
}
