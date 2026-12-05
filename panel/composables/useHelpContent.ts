import contentEn from '~/utils/help/content.en'
import contentVi from '~/utils/help/content.vi'
import type { HelpContent } from '~/utils/help/types'

const BY_LOCALE: Record<string, HelpContent> = { en: contentEn, vi: contentVi }

/** Help content for the current locale; a runtime missing in `vi` falls back to `en`. */
export function useHelpContent() {
  const { locale } = useI18n()
  return computed<HelpContent>(() => {
    const local = BY_LOCALE[locale.value]
    if (!local || local === contentEn) return contentEn
    return {
      ...local,
      runtimes: { ...contentEn.runtimes, ...local.runtimes }
    }
  })
}
