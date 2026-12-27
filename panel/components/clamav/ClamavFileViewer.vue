<template>
  <Teleport to="body">
    <div v-if="source" class="viewer-backdrop" @click.self="emit('close')" @keydown.esc="emit('close')">
      <div ref="dialog" class="viewer card" role="dialog" aria-modal="true" aria-label="File content" tabindex="-1">
        <header class="viewer-head">
          <code class="viewer-path">{{ source.label }}</code>
          <button type="button" class="btn btn-ghost btn-sm" @click="emit('close')">Close</button>
        </header>
        <p v-if="loading" class="muted">Loading…</p>
        <p v-else-if="error" class="alert alert-error">{{ error }}</p>
        <template v-else-if="file">
          <p class="muted viewer-info">
            {{ file.size.toLocaleString() }} bytes · shown as plain text, nothing is executed
            <template v-if="file.truncated"> · only the first 256 KB</template>
          </p>
          <p v-if="file.binary" class="alert alert-info">Binary file — it cannot be shown as text.</p>
          <pre v-else class="viewer-content">{{ file.content || '(empty file)' }}</pre>
        </template>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
export type ViewerSource = { label: string; query: Record<string, string> }

const props = defineProps<{ source: ViewerSource | null }>()
const emit = defineEmits<{ close: [] }>()

type FileView = { size: number; binary: boolean; truncated: boolean; content: string }

const dialog = ref<HTMLElement | null>(null)
const file = ref<FileView | null>(null)
const loading = ref(false)
const error = ref('')

watch(
  () => props.source,
  async (source) => {
    file.value = null
    error.value = ''
    if (!source) return
    loading.value = true
    void nextTick(() => dialog.value?.focus())
    try {
      const res = await $fetch<{ file: FileView }>('/api/security/clamav/file', { query: source.query })
      if (props.source === source) file.value = res.file
    } catch (e: unknown) {
      if (props.source === source) error.value = fetchApiErrorMessage(e, 'Could not open the file')
    } finally {
      if (props.source === source) loading.value = false
    }
  }
)
</script>

<style scoped>
.viewer-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1000;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem;
}

.viewer {
  width: min(900px, 100%);
  max-height: 90vh;
  display: flex;
  flex-direction: column;
  outline: none;
}

.viewer-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
}

.viewer-path {
  word-break: break-all;
  font-size: 0.8125rem;
}

.viewer-info {
  margin: 0.5rem 0;
  font-size: 0.8125rem;
}

.viewer-content {
  margin: 0;
  padding: 0.75rem;
  overflow: auto;
  min-height: 0;
  font-size: 0.75rem;
  line-height: 1.5;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  border-radius: 8px;
}

.muted {
  color: var(--muted);
}
</style>
