<template>
  <div class="card quarantine">
    <h3 class="section-title">Quarantine</h3>
    <p v-if="notice" class="alert" :class="noticeOk ? 'alert-success' : 'alert-error'" role="status">
      {{ notice }}
    </p>
    <p v-if="!items.length" class="muted empty">{{ loading ? 'Loading…' : 'No files in quarantine.' }}</p>
    <div v-else class="table-scroll">
      <table class="table">
        <thead>
          <tr>
            <th>Original file</th>
            <th>Threat</th>
            <th>Since</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="q in items" :key="q.id">
            <td>
              <span v-if="q.domain" class="domain">{{ q.domain }}</span>
              <code class="path">{{ q.relPath || q.path }}</code>
            </td>
            <td>{{ q.threat }}</td>
            <td class="time" :title="q.by">{{ new Date(q.quarantinedAt).toLocaleString() }}</td>
            <td class="row-actions">
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                @click="viewing = { label: q.path, query: { id: q.id } }"
              >
                View
              </button>
              <button type="button" class="btn btn-ghost btn-sm" :disabled="!!busyId" @click="restore(q)">
                Restore
              </button>
              <button type="button" class="btn btn-danger btn-sm" :disabled="!!busyId" @click="remove(q)">
                Delete
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <ClamavFileViewer :source="viewing" @close="viewing = null" />
  </div>
</template>

<script setup lang="ts">
import type { ViewerSource } from '~/components/clamav/ClamavFileViewer.vue'

type Item = {
  id: string
  path: string
  domain: string | null
  relPath: string
  threat: string
  quarantinedAt: string
  by: string
}

/** A file was restored or deleted. */
const emit = defineEmits<{ changed: [] }>()

const items = ref<Item[]>([])
const loading = ref(true)
const busyId = ref('')
const notice = ref('')
const noticeOk = ref(false)
const viewing = ref<ViewerSource | null>(null)

async function refresh() {
  try {
    const res = await $fetch<{ items?: Item[] }>('/api/security/clamav/quarantine')
    items.value = res.items ?? []
  } catch (e: unknown) {
    noticeOk.value = false
    notice.value = fetchApiErrorMessage(e, 'Could not load the quarantine')
  } finally {
    loading.value = false
  }
}

async function run(q: Item, url: string, method: 'POST' | 'DELETE', done: string) {
  busyId.value = q.id
  notice.value = ''
  try {
    await $fetch(url, { method })
    noticeOk.value = true
    notice.value = `${done}: ${q.path}`
  } catch (e: unknown) {
    noticeOk.value = false
    notice.value = fetchApiErrorMessage(e, 'Action failed')
  } finally {
    busyId.value = ''
  }
  await refresh()
  emit('changed')
}

async function restore(q: Item) {
  if (!confirm(`Put this file back into the website?\n\n${q.path}\n\nOnly do this if it is a false positive.`)) return
  await run(q, `/api/security/clamav/quarantine/${q.id}/restore`, 'POST', 'Restored')
}

async function remove(q: Item) {
  if (!confirm(`Delete this file for good? It cannot be restored.\n\n${q.path}`)) return
  await run(q, `/api/security/clamav/quarantine/${q.id}`, 'DELETE', 'Deleted')
}

onMounted(() => refresh())
defineExpose({ refresh })
</script>

<style scoped>
.quarantine {
  margin-top: 1rem;
}

.section-title {
  margin: 0 0 0.5rem;
  font-size: 0.9375rem;
}

.empty {
  margin: 0;
  font-size: 0.875rem;
}

.table-scroll {
  overflow-x: auto;
}

.table {
  width: 100%;
  font-size: 0.8125rem;
}

.path {
  word-break: break-all;
}

.domain {
  font-weight: 600;
  margin-right: 0.5rem;
}

.time {
  white-space: nowrap;
}

.row-actions {
  white-space: nowrap;
  text-align: right;
}

.row-actions .btn + .btn {
  margin-left: 0.35rem;
}

.muted {
  color: var(--muted);
}
</style>
