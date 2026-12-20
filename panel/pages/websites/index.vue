<template>
  <div>
    <div class="header">
      <div>
        <h1>Websites</h1>
      </div>
      <NuxtLink v-if="isAdmin" to="/websites/create" class="btn btn-primary">+ Create website</NuxtLink>
    </div>

    <PageAlert :message="msg" :success="ok" :alert-key="alertKey" @dismiss="clearAlert" />

    <div v-if="pendingCreate" class="card pending-create">
      <span>
        Deploying <strong>{{ pendingCreate.domain }}</strong> in progress.
      </span>
      <NuxtLink to="/websites/create" class="btn btn-ghost btn-sm">View log</NuxtLink>
    </div>

    <div v-if="listLoading" class="card table-wrap" aria-busy="true">
      <table class="table">
        <thead>
          <tr>
            <th>Domain</th>
            <th>Runtime</th>
            <th>Status</th>
            <th>GitHub</th>
            <th class="created-col">Created</th>
            <th class="col-actions">Actions</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="n in 5" :key="n" aria-hidden="true">
            <td><span class="skeleton skeleton-line" style="width: 70%" /></td>
            <td><span class="skeleton skeleton-text" style="width: 3.5rem" /></td>
            <td><span class="skeleton skeleton-text" style="width: 3.25rem" /></td>
            <td><span class="skeleton skeleton-line" style="width: 55%" /></td>
            <td class="created-col"><span class="skeleton skeleton-text" style="width: 5rem" /></td>
            <td class="col-actions">
              <span class="skeleton skeleton-text" style="width: 4.5rem; margin-left: auto" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-else-if="!sites.length" class="card muted">No websites yet. Create your first site.</div>
    <div v-else class="card table-wrap">
      <table class="table">
        <thead>
          <tr>
            <th>Domain</th>
            <th>Runtime</th>
            <th>Status</th>
            <th>GitHub</th>
            <th class="created-col">Created</th>
            <th class="col-actions">Actions</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="s in sites" :key="s.domain" :class="{ 'row-pending': !!s.pendingDeleteAt, 'row-inactive': !!s.suspendedAt && !s.pendingDeleteAt }">
            <td><strong>{{ s.domain }}</strong></td>
            <td>
              <NuxtLink
                v-if="getRuntimeInfo(s.runtime) && isAdmin"
                :to="`/help/runtimes/${s.runtime}`"
                :class="runtimeBadgeClass(s.runtime)"
                title="How this runtime works"
              >
                {{ runtimeLabel(s.runtime) }}
              </NuxtLink>
              <span v-else-if="getRuntimeInfo(s.runtime)" :class="runtimeBadgeClass(s.runtime)">{{ runtimeLabel(s.runtime) }}</span>
              <span v-else class="badge">{{ s.runtime || '—' }}</span>
            </td>
            <td>
              <span v-if="s.pendingDeleteAt" class="badge badge-pending" :title="s.pendingDeleteExpiresAt || ''">
                Pending delete
              </span>
              <span v-else-if="s.suspendedAt" class="status-inactive">Inactive</span>
              <span v-else-if="s.runtimeProblem" class="pill pill-warn" :title="s.runtimeProblem">Needs recreate</span>
              <span v-else class="status-active">Active</span>
            </td>
            <td class="github-cell">{{ s.githubUrl || '—' }}</td>
            <td class="created-col">{{ formatDate(s.createdAt) }}</td>
            <td class="col-actions">
              <div class="action-row">
                <button
                  v-if="s.pendingDeleteAt && can(s.domain, 'delete')"
                  type="button"
                  class="btn btn-ghost btn-sm"
                  :disabled="busy === s.domain"
                  @click="restoreSite(s.domain)"
                >
                  {{ busy === s.domain ? 'Restoring…' : 'Restore' }}
                </button>
                <NuxtLink
                  v-if="can(s.domain, 'files')"
                  :to="`/websites/${encodeURIComponent(s.domain)}/files`"
                  class="btn btn-ghost btn-sm manager-link"
                  title="File manager"
                >
                  <AppIcon name="folder" :size="14" />
                  <span>Files</span>
                </NuxtLink>
                <NuxtLink
                  :to="`/websites/${encodeURIComponent(s.domain)}`"
                  class="btn btn-ghost btn-sm manager-link"
                  title="Manager"
                >
                  <AppIcon name="settings" :size="14" />
                  <span>Manager</span>
                </NuxtLink>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup lang="ts">
const { isAdmin, can } = useAuthMe()

type Site = {
  domain: string
  runtime: string
  githubUrl?: string
  createdAt?: string
  pendingDeleteAt?: string | null
  pendingDeleteExpiresAt?: string | null
  suspendedAt?: string | null
  /** Unknown runtime or site from an older dpanel version (no runtime state). */
  runtimeProblem?: string | null
}

const { data, pending, refresh } = useFetch<{ sites: Site[] }>('/api/websites')
const sites = computed(() => data.value?.sites ?? [])
const listLoading = computed(() => pending.value)
const busy = ref('')
const pendingCreate = ref<{ domain: string } | null>(null)
const createOpSession = useCreateOpSession()
const { msg, ok, alertKey, clearAlert, showAlert } = usePageAlert()

onMounted(() => {
  if (!import.meta.client) return
  const session = createOpSession.load()
  if (!session?.domain) return
  void $fetch<{ status?: string; op?: string }>(
    `/api/websites/${encodeURIComponent(session.domain)}/operation`
  )
    .then((s) => {
      if (s.status !== 'running' || s.op !== 'deploy') return
      pendingCreate.value = { domain: session.domain }
    })
    .catch(() => {})
})

function formatDate(iso?: string) {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-US')
}

async function restoreSite(domain: string) {
  busy.value = domain
  clearAlert()
  try {
    await $fetch(`/api/websites/${encodeURIComponent(domain)}/restore`, { method: 'POST' })
    showAlert(`Restored ${domain}`, true)
    await refresh()
  } catch (e: unknown) {
    const err = e as { data?: { statusMessage?: string }; statusMessage?: string }
    showAlert(err.data?.statusMessage || err.statusMessage || 'Restore failed', false)
  } finally {
    busy.value = ''
  }
}
</script>

<style scoped>
.header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 1.25rem;
  flex-wrap: wrap;
  gap: 0.75rem;
}
.header h1 {
  margin: 0 0 0.25rem;
}
.pending-create {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
  margin-bottom: 1rem;
  padding: 0.75rem 1rem;
  border-color: var(--accent-muted);
  background: var(--accent-muted);
}
.muted {
  color: var(--muted);
}
.table-wrap {
  overflow-x: auto;
}
.col-actions {
  text-align: right;
  white-space: nowrap;
}
.action-row {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  justify-content: flex-end;
}
.manager-link {
  text-decoration: none;
}
.github-cell {
  max-width: min(280px, 28vw);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--text-sm);
}
.created-col {
  font-size: var(--text-xs);
  color: var(--muted);
  white-space: nowrap;
}
.row-pending td,
.row-inactive td {
  opacity: 0.92;
}
</style>
