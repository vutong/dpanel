<template>
  <div class="help-code">
    <div class="help-code-head">
      <span class="help-code-lang">{{ code.lang }}</span>
      <button type="button" class="btn btn-ghost btn-sm" @click="copyText(code.code)">
        {{ copyFeedback ? t('help.copied') : t('help.copy') }}
      </button>
    </div>
    <pre class="cli help-code-pre"><code>{{ code.code }}</code></pre>
  </div>
</template>

<script setup lang="ts">
import type { HelpCode } from '~/utils/help/types'

defineProps<{ code: HelpCode }>()

const { t } = useI18n()
const { copyFeedback, copyText } = useCopyText()
</script>

<style scoped>
.help-code {
  margin-top: 0.75rem;
}

.help-code-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.help-code-lang {
  font-size: var(--text-xs);
  color: var(--muted);
  font-family: var(--font-mono);
}

.help-code-pre {
  margin-top: 0.35rem;
}
</style>
