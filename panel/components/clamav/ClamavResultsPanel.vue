<template>
  <div class="results">
    <div v-if="loading" class="card summary" aria-busy="true">
      <dl class="meta" aria-hidden="true">
        <div v-for="n in 4" :key="n">
          <dt><span class="skeleton skeleton-line-sm" style="width: 3rem" /></dt>
          <dd><span class="skeleton skeleton-line" style="width: 70%; margin-top: 0.35rem" /></dd>
        </div>
      </dl>
    </div>

    <div v-else-if="!scan" class="card muted empty-card">
      Click <strong>View</strong> on a scan above to see its result.
    </div>

    <template v-else>
      <div class="card summary">
        <dl class="meta">
          <div>
            <dt>Target</dt>
            <dd><code>{{ scan.scanPath }}</code></dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>{{ statusLabel(scan.status) }}</dd>
          </div>
          <div>
            <dt>Started</dt>
            <dd>{{ formatTime(scan.startedAt) }}</dd>
          </div>
          <div v-if="scan.finishedAt">
            <dt>Finished</dt>
            <dd>{{ formatTime(scan.finishedAt) }}</dd>
          </div>
          <div>
            <dt>Infected</dt>
            <dd>
              <strong>{{ scan.status === 'running' ? '—' : scan.infectedCount ?? 0 }}</strong>
            </dd>
          </div>
        </dl>

        <p v-if="scan.status === 'error'" class="alert alert-error">{{ scan.error || 'Scan failed' }}</p>
        <p v-else-if="scan.status === 'running'" class="muted">Scan still running…</p>
      </div>

      <div v-if="hits.length" class="card hits-card">
        <div class="section-head">
          <h3 class="section-title">Infected files</h3>
          <button
            v-if="presentPaths.length > 1"
            type="button"
            class="btn btn-danger btn-sm"
            :disabled="busy"
            @click="quarantine(presentPaths)"
          >
            Quarantine all ({{ presentPaths.length }})
          </button>
        </div>
        <p class="muted hint">
          ClamAV only reports files. <strong>Quarantine</strong> moves a file out of the website; you can
          restore it below if it was a false positive.
        </p>
        <p v-if="notice" class="alert" :class="noticeOk ? 'alert-success' : 'alert-error'" role="status">
          {{ notice }}
        </p>
        <div class="table-scroll">
          <table class="table">
            <thead>
              <tr>
                <th>File</th>
                <th>Threat</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="h in hits" :key="h.path">
                <td>
                  <span v-if="h.domain" class="domain">{{ h.domain }}</span>
                  <code class="path">{{ h.relPath || h.path }}</code>
                </td>
                <td>{{ threatOf(h.line) }}</td>
                <td class="row-actions">
                  <template v-if="states[h.path] === 'present'">
                    <button type="button" class="btn btn-ghost btn-sm" @click="view(h.path)">View</button>
                    <button
                      type="button"
                      class="btn btn-danger btn-sm"
                      :disabled="busy"
                      @click="quarantine([h.path])"
                    >
                      Quarantine
                    </button>
                  </template>
                  <span v-else-if="states[h.path] === 'quarantined'" class="muted">Quarantined</span>
                  <span v-else-if="states[h.path] === 'missing'" class="muted">No longer there</span>
                  <span v-else class="muted">—</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div v-else-if="scan.status === 'ok'" class="card muted empty-card">
        No infections detected in this scan.
      </div>
    </template>

    <ClamavFileViewer :source="viewing" @close="viewing = null" />
  </div>
</template>

<script setup lang="ts">
import type { ClamavScanDetail } from '~/composables/useClamavScan'
import type { ViewerSource } from '~/components/clamav/ClamavFileViewer.vue'

/** Same limit as the server (MAX_QUARANTINE_BULK). */
const BULK_MAX = 200

const props = defineProps<{
  scanId?: string | null
}>()

/** A file went into quarantine. */
const emit = defineEmits<{ changed: [] }>()

type HitState = 'present' | 'quarantined' | 'missing'

const scan = ref<ClamavScanDetail | null>(null)
const states = ref<Record<string, HitState>>({})
const loading = ref(false)
const busy = ref(false)
const notice = ref('')
const noticeOk = ref(false)
const viewing = ref<ViewerSource | null>(null)

const hits = computed(() => scan.value?.infected ?? [])
const presentPaths = computed(() =>
  hits.value.filter((h) => states.value[h.path] === 'present').map((h) => h.path)
)

async function load(id?: string | null) {
  const target = id ?? props.scanId
  notice.value = ''
  states.value = {}
  if (!target) {
    scan.value = null
    return
  }
  loading.value = true
  try {
    const res = await $fetch<{ scan?: ClamavScanDetail | null }>(
      `/api/security/clamav/scans?id=${encodeURIComponent(target)}`
    )
    scan.value = res.scan ?? null
  } catch {
    scan.value = null
  } finally {
    loading.value = false
  }
  await loadStates()
}

async function loadStates() {
  const id = scan.value?.id
  if (!id || !hits.value.length) return
  try {
    const res = await $fetch<{ files?: Record<string, HitState> }>('/api/security/clamav/quarantine', {
      query: { scanId: id }
    })
    if (scan.value?.id === id) states.value = res.files ?? {}
  } catch (e: unknown) {
    noticeOk.value = false
    notice.value = fetchApiErrorMessage(e, 'Could not check the files')
  }
}

function view(path: string) {
  if (!scan.value) return
  viewing.value = { label: path, query: { scanId: scan.value.id, path } }
}

async function quarantine(all: string[]) {
  if (!scan.value || !all.length) return
  const paths = all.slice(0, BULK_MAX)
  const what = paths.length === 1 ? paths[0] : `${paths.length} files`
  if (
    !confirm(
      `Move ${what} to quarantine?\n\nIf the website needs this file (index.php, wp-config.php…), it stops working until you put a clean copy back.`
    )
  ) {
    return
  }
  busy.value = true
  notice.value = ''
  try {
    const res = await $fetch<{ moved: number; failed: { path: string; error: string }[] }>(
      '/api/security/clamav/quarantine',
      { method: 'POST', body: { scanId: scan.value.id, paths } }
    )
    noticeOk.value = !res.failed.length
    notice.value = `${res.moved} file(s) moved to quarantine.`
    const first = res.failed[0]
    if (first) notice.value += ` ${res.failed.length} failed — ${first.path}: ${first.error}`
  } catch (e: unknown) {
    noticeOk.value = false
    notice.value = fetchApiErrorMessage(e, 'Quarantine failed')
  } finally {
    busy.value = false
  }
  await loadStates()
  emit('changed')
}

function threatOf(line: string) {
  return line.match(/:\s*([^:]+?)\s+FOUND\s*$/)?.[1] || '—'
}

function formatTime(iso: string) {
  try {
    return new Date(iso).toLocaleString()
  } catch {
    return iso
  }
}

function statusLabel(st: string) {
  if (st === 'running') return 'Running'
  if (st === 'error') return 'Error'
  return 'Complete'
}

watch(
  () => props.scanId,
  (id) => load(id),
  { immediate: true }
)

defineExpose({ load, loadStates, scan })
</script>

<style scoped>
.empty-card {
  padding: 1rem;
  font-size: 0.875rem;
}

.summary {
  margin-bottom: 1rem;
}

.meta {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  gap: 0.75rem 1.5rem;
  margin: 0;
}

.meta dt {
  font-size: 0.75rem;
  color: var(--muted);
}

.meta dd {
  margin: 0;
  font-weight: 600;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.section-title {
  margin: 0;
  font-size: 0.9375rem;
}

.hint {
  margin: 0.35rem 0 0.75rem;
  font-size: 0.8125rem;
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

.row-actions {
  white-space: nowrap;
  text-align: right;
}

.row-actions .btn + .btn {
  margin-left: 0.35rem;
}

.domain {
  font-weight: 600;
  margin-right: 0.5rem;
}

.muted {
  color: var(--muted);
}
</style>
