<template>
  <section class="section">
    <div class="rt-head">
      <h2 class="section-title">Runtime</h2>
      <button type="button" class="btn btn-ghost btn-sm" :disabled="pending" @click="reload">Refresh</button>
    </div>

    <div v-if="pending" class="card rt-card" aria-busy="true">
      <span class="skeleton skeleton-line" style="width: 40%" />
      <span class="skeleton skeleton-line-sm" style="width: 60%" />
      <span class="skeleton skeleton-block" style="height: 4rem" />
    </div>
    <div v-else-if="loadError" class="alert alert-error">{{ loadError }}</div>
    <template v-else-if="view">
      <div v-if="view.lastErrors.length" class="alert alert-error rt-errors">
        <strong>dpanel.yml has problems — the last deploy stopped before building.</strong>
        <ul>
          <li v-for="(e, i) in view.lastErrors" :key="i">
            <code v-if="e.path">{{ e.path }}</code> {{ e.message }}
            <NuxtLink v-if="isAdmin" :to="manifestHelpLink(e.path)" class="rt-help-link">Help</NuxtLink>
          </li>
        </ul>
      </div>

      <div class="card rt-card">
        <dl class="rt-meta">
          <div>
            <dt>Active release</dt>
            <dd>
              <code v-if="view.activeRelease">{{ view.activeRelease }}</code>
              <span v-else class="muted">Nothing deployed yet — click Deploy</span>
            </dd>
          </div>
          <div v-if="view.activeColor">
            <dt>Color</dt>
            <dd>{{ view.activeColor }}</dd>
          </div>
          <div v-if="view.activeUpstream">
            <dt>Upstream</dt>
            <dd><code>{{ view.activeUpstream }}</code></dd>
          </div>
          <div v-if="view.pending">
            <dt>Queued</dt>
            <dd>Deploy from {{ view.pending.source }} waits for the running op</dd>
          </div>
        </dl>

        <table v-if="view.services.length" class="table rt-table">
          <thead>
            <tr>
              <th>Service</th>
              <th>Port</th>
              <th>Limits</th>
              <th>Env groups</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="s in view.services" :key="s.name">
              <td>
                <strong>{{ s.name }}</strong>
                <span v-if="s.public" class="pill pill-ok rt-pill">public</span>
                <div class="rt-sub"><code>{{ s.container || '—' }}</code></div>
              </td>
              <td>{{ s.port ?? '—' }}</td>
              <td>{{ limitText(s.memoryMb, s.cpus) }}</td>
              <td>{{ s.envGroups.length ? s.envGroups.join(', ') : '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="view.cron.length" class="card rt-card">
        <h3 class="rt-sub-title">Cron jobs</h3>
        <table class="table rt-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Schedule</th>
              <th>Service</th>
              <th>Command</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="c in view.cron" :key="c.name">
              <td>{{ c.name }}</td>
              <td><code>{{ c.schedule }}</code></td>
              <td>{{ c.service }}</td>
              <td><code class="rt-cmd">{{ c.run.join(' ') }}</code></td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="card rt-card">
        <h3 class="rt-sub-title">Releases</h3>
        <p v-if="!view.releases.length" class="muted">No releases yet.</p>
        <table v-else class="table rt-table">
          <thead>
            <tr>
              <th>Release</th>
              <th>Source</th>
              <th>Status</th>
              <th class="col-actions">Actions</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in view.releases" :key="r.id">
              <td>
                <code>{{ r.id }}</code>
                <div class="rt-sub">{{ formatDate(r.createdAt) }}</div>
              </td>
              <td>
                <code v-if="r.tag">{{ r.tag }}</code>
                <code v-else-if="r.commit">{{ r.commit.slice(0, 10) }}</code>
                <span v-else class="muted">files</span>
              </td>
              <td>
                <span v-if="r.status === 'active'" class="status-active">Active</span>
                <span v-else-if="r.status === 'failed'" class="pill pill-warn" :title="r.error || ''">Failed</span>
                <span v-else-if="r.status === 'previous'" class="status-inactive">Previous</span>
                <span v-else class="pill">{{ r.status }}</span>
                <div v-if="r.status === 'failed' && r.error" class="rt-sub rt-err">{{ r.error }}</div>
              </td>
              <td class="col-actions">
                <button
                  v-if="r.status === 'previous'"
                  type="button"
                  class="btn btn-ghost btn-sm"
                  :disabled="disabled || rollingBack !== ''"
                  @click="rollback(r.id)"
                >
                  {{ rollingBack === r.id ? 'Starting…' : 'Rollback' }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-if="isAdmin" class="rt-foot muted">
          Failed deploy? <NuxtLink :to="`/help/runtimes/${view.runtime}#troubleshooting`">Troubleshooting</NuxtLink>
          · <NuxtLink to="/help/deploy">How deploy works</NuxtLink>
        </p>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
const { isAdmin } = useAuthMe()
type ReleaseView = {
  id: string
  commit: string | null
  tag: string | null
  status: 'building' | 'starting' | 'active' | 'previous' | 'failed'
  createdAt: string
  error?: string
}

export type RuntimeViewData = {
  runtime: string
  activeRelease: string | null
  activeColor: string | null
  activeUpstream: string | null
  releases: ReleaseView[]
  lastErrors: { path: string; message: string }[]
  services: {
    name: string
    public: boolean
    port: number | null
    container: string | null
    envGroups: string[]
    memoryMb: number | null
    cpus: number | null
  }[]
  cron: { name: string; schedule: string; service: string; run: string[] }[]
  envGroups: string[]
  settings: {
    allowInternalApi: boolean
    databaseAccess: boolean
    webhook: { hookId: string } | null
    registry: { server: string; username: string } | null
    deployKey: { publicKey: string; fingerprint: string; createdAt: string } | null
  }
  pending: { requestedAt: string; source: string } | null
}

const props = defineProps<{ domain: string; disabled?: boolean }>()
const emit = defineEmits<{
  started: [payload: { op: 'rollback' }]
  error: [message: string]
  loaded: [view: RuntimeViewData]
}>()

const view = ref<RuntimeViewData | null>(null)
const pending = ref(true)
const loadError = ref('')
const rollingBack = ref('')

function errorText(e: unknown, fallback: string): string {
  const err = e as { data?: { statusMessage?: string }; statusMessage?: string }
  return err.data?.statusMessage || err.statusMessage || fallback
}

async function reload() {
  pending.value = true
  loadError.value = ''
  try {
    view.value = await $fetch<RuntimeViewData>(`/api/websites/${encodeURIComponent(props.domain)}/runtime`)
    emit('loaded', view.value)
  } catch (e: unknown) {
    loadError.value = errorText(e, 'Could not read runtime state')
  } finally {
    pending.value = false
  }
}

async function rollback(releaseId: string) {
  if (!import.meta.client || !confirm(`Switch the site back to release ${releaseId}?`)) return
  rollingBack.value = releaseId
  try {
    await $fetch(`/api/websites/${encodeURIComponent(props.domain)}/rollback`, {
      method: 'POST',
      body: { releaseId }
    })
    emit('started', { op: 'rollback' })
  } catch (e: unknown) {
    emit('error', errorText(e, 'Could not start rollback'))
  } finally {
    rollingBack.value = ''
  }
}

function limitText(memoryMb: number | null, cpus: number | null): string {
  const parts: string[] = []
  if (memoryMb) parts.push(`${memoryMb} MB`)
  if (cpus) parts.push(`${cpus} CPU`)
  return parts.length ? parts.join(' · ') : 'No limit'
}

function formatDate(iso?: string) {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-US')
}

watch(() => props.domain, () => void reload(), { immediate: true })

defineExpose({ reload })
</script>

<style scoped>
.rt-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 0.75rem;
}
.rt-head .section-title {
  margin: 0;
}
.rt-card {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  margin-bottom: 0.75rem;
  overflow-x: auto;
}
.rt-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem 2rem;
  margin: 0;
}
.rt-meta dt {
  font-size: var(--text-xs);
  color: var(--muted);
}
.rt-meta dd {
  margin: 0;
}
.rt-sub {
  font-size: var(--text-xs);
  color: var(--muted);
  margin-top: 0.15rem;
}
.rt-err {
  color: var(--danger);
}
.rt-sub-title {
  margin: 0;
  font-size: var(--text-md);
}
.rt-pill {
  margin-left: 0.4rem;
}
.rt-cmd {
  word-break: break-all;
}
.rt-errors ul {
  margin: 0.5rem 0 0;
  padding-left: 1.2rem;
}
.rt-help-link {
  margin-left: 0.4rem;
}
.rt-foot {
  margin: 0;
  font-size: var(--text-xs);
}
.col-actions {
  text-align: right;
  white-space: nowrap;
}
.muted {
  color: var(--muted);
}
</style>
