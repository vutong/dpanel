<template>
  <div v-if="open" class="snap-backdrop" @click.self="close">
    <div class="snap-modal card" role="dialog" aria-modal="true" aria-labelledby="snap-title">
      <h2 id="snap-title">Rollback Dpanel</h2>
      <p class="snap-sub">
        Snapshots are taken before each update. Rollback restores the panel and its services; websites, databases,
        users and API keys stay as they are now.
      </p>
      <p class="snap-sub">
        If the panel does not open, use SSH: <code>sudo dpanel snapshots</code>, then
        <code>sudo dpanel rollback &lt;id&gt;</code>.
      </p>

      <p v-if="error" class="alert alert-error">{{ error }}</p>

      <div class="snap-table">
        <table class="table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Version</th>
              <th title="Files only, without Docker images">Size</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr v-if="loading" aria-busy="true">
              <td><span class="skeleton skeleton-text" style="width: 9rem" /></td>
              <td><span class="skeleton skeleton-text" /></td>
              <td><span class="skeleton skeleton-text" /></td>
              <td><span class="skeleton skeleton-text" style="width: 8rem" /></td>
            </tr>
            <template v-else>
              <tr v-for="s in snapshots" :key="s.id">
                <td>
                  {{ formatDate(s.createdAt) }}
                  <div class="snap-id">{{ s.id }}</div>
                </td>
                <td>{{ s.version }}</td>
                <td>{{ s.sizeBytes == null ? '—' : formatBytes(s.sizeBytes) }}</td>
                <td>
                  <div class="snap-actions">
                    <IconButton
                      icon="rotate-ccw"
                      :title="busyId === s.id && action === 'rollback' ? 'Starting…' : 'Rollback'"
                      :disabled="!!busyId"
                      @click="rollback(s)"
                    />
                    <IconButton
                      icon="trash"
                      :title="busyId === s.id && action === 'delete' ? 'Deleting…' : 'Delete'"
                      variant="danger"
                      :disabled="!!busyId"
                      @click="remove(s)"
                    />
                  </div>
                </td>
              </tr>
              <tr v-if="!snapshots.length && !error">
                <td colspan="4" class="snap-empty">No snapshots.</td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>

      <footer class="snap-footer">
        <button type="button" class="btn btn-ghost" :disabled="!!busyId" @click="close">Close</button>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { formatBytes } from '~/composables/useFormatBytes'

type Snapshot = { id: string; version: string; createdAt: string; sizeBytes: number | null }

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: []; started: []; changed: [count: number] }>()

const snapshots = ref<Snapshot[]>([])
const loading = ref(false)
const error = ref('')
const busyId = ref('')
const action = ref<'rollback' | 'delete'>('rollback')

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) void load()
  }
)

function errorText(e: unknown, fallback: string): string {
  const err = e as { data?: { statusMessage?: string }; statusMessage?: string }
  return err.data?.statusMessage || err.statusMessage || fallback
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString()
}

async function load() {
  loading.value = true
  error.value = ''
  snapshots.value = []
  try {
    const res = await $fetch<{ snapshots: Snapshot[] }>('/api/system/update/snapshots')
    snapshots.value = res.snapshots
    emit('changed', res.snapshots.length)
  } catch (e) {
    error.value = errorText(e, 'Could not load snapshots')
  } finally {
    loading.value = false
  }
}

function close() {
  if (!busyId.value) emit('close')
}

async function rollback(s: Snapshot) {
  if (
    !confirm(
      `Roll back dpanel to version ${s.version} (${formatDate(s.createdAt)})?\n\nThe panel restarts and websites may be interrupted briefly.`
    )
  ) {
    return
  }
  busyId.value = s.id
  action.value = 'rollback'
  error.value = ''
  try {
    await $fetch('/api/system/update/rollback', { method: 'POST', body: { id: s.id } })
    emit('started')
  } catch (e) {
    error.value = errorText(e, 'Could not start rollback')
  } finally {
    busyId.value = ''
  }
}

async function remove(s: Snapshot) {
  if (!confirm(`Delete the snapshot of ${formatDate(s.createdAt)}?\n\nYou can no longer roll back to it.`)) return
  busyId.value = s.id
  action.value = 'delete'
  error.value = ''
  try {
    await $fetch(`/api/system/update/snapshots/${s.id}`, { method: 'DELETE' })
    snapshots.value = snapshots.value.filter((x) => x.id !== s.id)
    emit('changed', snapshots.value.length)
  } catch (e) {
    error.value = errorText(e, 'Could not delete snapshot')
  } finally {
    busyId.value = ''
  }
}
</script>

<style scoped>
.snap-backdrop {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem;
  background: rgba(0, 0, 0, 0.55);
}
.snap-modal {
  width: 100%;
  max-width: 640px;
  max-height: 88vh;
  overflow: auto;
}
.snap-sub {
  margin: 0.35rem 0 1rem;
  color: var(--muted);
  font-size: var(--text-sm);
}
.snap-table {
  overflow-x: auto;
}
.snap-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
}
.snap-id {
  color: var(--muted);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
}
.snap-empty {
  color: var(--muted);
}
.snap-footer {
  display: flex;
  justify-content: flex-end;
  margin-top: 1rem;
}
</style>
