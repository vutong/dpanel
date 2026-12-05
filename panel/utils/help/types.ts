import type { RuntimeId } from '../runtimes'

export type { RuntimeId }

/** Help content shape (docs/runtimes/help-menu.md §5). en and vi files share this type. */
export type HelpContent = {
  /** /help decision table, in priority order. Rows of unavailable runtimes are hidden. */
  chooser: { project: string; runtime: RuntimeId }[]
  quickStart: string[]
  runtimes: Partial<Record<RuntimeId, HelpRuntime>>
  /** /help/manifest — dpanel.yml reference. */
  manifest: HelpDoc
  /** /help/deploy — deploy, rollback, env groups, webhook, CI. */
  deploy: HelpDoc
}

export type HelpCode = {
  lang: 'yaml' | 'bash' | 'dockerfile' | 'text'
  code: string
}

export type HelpRuntime = {
  id: RuntimeId
  /** One sentence: what this runtime is. */
  summary: string
  useFor: string[]
  notFor: string[]
  repoNeeds: string[]
  setup: { title: string; text?: string; code?: HelpCode }[]
  /** Where the app must listen. */
  port: string
  /** Where environment variables live. */
  env: string
  deploy: string[]
  troubleshooting: { problem: string; fix: string }[]
}

export type HelpTable = {
  head: string[]
  rows: string[][]
}

/** One collapsible section of a Help doc page; `id` is the URL anchor. */
export type HelpDocSection = {
  id: string
  title: string
  text?: string[]
  list?: string[]
  table?: HelpTable
  code?: HelpCode[]
  /** Open by default. */
  open?: boolean
}

export type HelpDoc = {
  intro: string[]
  sections: HelpDocSection[]
}
