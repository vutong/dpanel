<template>
  <div>
    <div class="header">
      <h1>Tunnels</h1>
      <button type="button" class="btn btn-primary" :disabled="data?.installed === false" @click="openCreate">
        + Add tunnel
      </button>
    </div>

    <p class="page-desc">
      Cloudflare Tunnel (<code>cloudflared</code>) connects this server to Cloudflare without opening ports. In
      Cloudflare Zero Trust → Networks → Tunnels, create a tunnel and copy its token (or the whole
      <code>cloudflared service install …</code> line). Route each public hostname to <code>http://127.0.0.1:80</code> (HTTP, not HTTPS — Cloudflare handles SSL);
      the hostname must match a website domain in dpanel.
      You can connect several tunnels, even from different Cloudflare accounts.
    </p>

    <!-- cloudflared on the host -->
    <div class="card host-card">
      <template v-if="pending">
        <span class="skeleton skeleton-line" style="width: 16rem" />
      </template>
      <template v-else-if="data?.hostError">
        <span class="status-inactive">Unknown</span>
        <span class="muted">{{ data.hostError }}</span>
      </template>
      <template v-else-if="data?.installed">
        <span class="status-active">cloudflared installed</span>
        <span v-if="data.version" class="muted">v{{ data.version }}</span>
        <span v-if="data.legacyService === 'active'" class="pill pill-warn" title="Installed outside dpanel">
          cloudflared.service (outside dpanel) active
        </span>
      </template>
      <template v-else>
        <span class="status-inactive">cloudflared not installed</span>
        <button type="button" class="btn btn-ghost btn-sm" :disabled="installing" @click="installCf">
          {{ installing ? 'Installing…' : 'Install cloudflared' }}
        </button>
      </template>
    </div>
    <p v-if="pageError" class="alert alert-error">{{ pageError }}</p>

    <div v-if="pending" class="card table-wrap" aria-busy="true">
      <table class="table">
        <thead>
          <tr>
            <th>Cloudflare account</th>
            <th>Tunnel ID</th>
            <th>Status</th>
            <th>Added</th>
            <th class="col-actions">Action</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="n in 3" :key="n" aria-hidden="true">
            <td><span class="skeleton skeleton-line" style="width: 60%" /></td>
            <td><span class="skeleton skeleton-line" style="width: 80%" /></td>
            <td><span class="skeleton skeleton-text" style="width: 4rem" /></td>
            <td><span class="skeleton skeleton-text" style="width: 6rem" /></td>
            <td class="col-actions"><span class="skeleton skeleton-text" style="width: 5rem; margin-left: auto" /></td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-else-if="!tunnels.length" class="card muted">No tunnels yet. Add one with a token from Cloudflare.</div>
    <div v-else class="card table-wrap">
      <table class="table">
        <thead>
          <tr>
            <th>Cloudflare account</th>
            <th>Tunnel ID</th>
            <th>Status</th>
            <th>Added</th>
            <th class="col-actions">Action</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in tunnels" :key="row.id">
            <td>
              <div>{{ row.email }}</div>
              <div class="meta mono">{{ row.accountTag }}</div>
            </td>
            <td><code class="mono">{{ row.id }}</code></td>
            <td>
              <span :class="row.state === 'active' ? 'status-active' : 'status-inactive'">
                {{ stateLabel(row.state) }}
              </span>
            </td>
            <td class="meta">{{ formatDate(row.createdAt) }}</td>
            <td class="col-actions">
              <div class="actions">
                <IconButton icon="file" title="Logs" @click="openLogs(row)" />
                <IconButton icon="refresh" title="Restart" :disabled="busyId === row.id" @click="restart(row)" />
                <IconButton
                  icon="trash"
                  title="Delete"
                  variant="danger"
                  :disabled="busyId === row.id"
                  @click="confirmDelete(row)"
                />
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Add modal -->
    <div v-if="createOpen" class="modal-backdrop" @click.self="closeCreate">
      <div class="modal card" role="dialog" aria-labelledby="add-tunnel-title">
        <h2 id="add-tunnel-title">Add tunnel</h2>
        <div class="field">
          <label class="label" for="tunnel-email">Cloudflare e-mail</label>
          <input
            id="tunnel-email"
            v-model="form.email"
            class="input"
            type="email"
            autocomplete="off"
            placeholder="you@example.com"
          />
          <p class="hint">The account that owns the tunnel — only used to tell tunnels apart.</p>
        </div>
        <div class="field">
          <label class="label" for="tunnel-token">Tunnel token</label>
          <textarea
            id="tunnel-token"
            v-model="form.token"
            class="input token-input"
            rows="4"
            spellcheck="false"
            autocomplete="off"
            placeholder="eyJhIjoi…  (or: sudo cloudflared service install eyJhIjoi…)"
          />
          <p class="hint">Stored only on the server (root-only file), never shown again.</p>
        </div>
        <p v-if="createError" class="alert alert-error">{{ createError }}</p>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" :disabled="creating" @click="closeCreate">Cancel</button>
          <button type="button" class="btn btn-primary" :disabled="creating" @click="submitCreate">
            {{ creating ? 'Connecting…' : 'Connect' }}
          </button>
        </div>
      </div>
    </div>

    <!-- Logs modal -->
    <div v-if="logsFor" class="modal-backdrop" @click.self="logsFor = null">
      <div class="modal modal-wide card" role="dialog" aria-labelledby="tunnel-logs-title">
        <h2 id="tunnel-logs-title">Tunnel logs</h2>
        <p class="meta mono">{{ logsFor.id }}</p>
        <div v-if="logsLoading" aria-busy="true">
          <span v-for="n in 6" :key="n" class="skeleton skeleton-line" style="display: block; margin: 0.4rem 0" />
        </div>
        <pre v-else class="log-pre">{{ logsText || 'No log lines.' }}</pre>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" :disabled="logsLoading" @click="loadLogs">Refresh</button>
          <button type="button" class="btn btn-primary" @click="logsFor = null">Close</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
type TunnelRow = {
  id: string
  email: string
  accountTag: string
  createdAt: string
  state: string
  enabled: boolean
}

type TunnelsResponse = {
  installed: boolean | null
  version: string
  legacyService: string
  hostError: string
  tunnels: TunnelRow[]
}

const { data, pending, refresh } = useFetch<TunnelsResponse>('/api/tunnels')
const tunnels = computed(() => data.value?.tunnels ?? [])

const pageError = ref('')
const installing = ref(false)
const busyId = ref<string | null>(null)

const createOpen = ref(false)
const creating = ref(false)
const createError = ref('')
const form = reactive({ email: '', token: '' })

const logsFor = ref<TunnelRow | null>(null)
const logsText = ref('')
const logsLoading = ref(false)

function errMsg(e: unknown, fallback: string) {
  const err = e as { data?: { statusMessage?: string }; statusMessage?: string }
  return err.data?.statusMessage || err.statusMessage || fallback
}

function stateLabel(state: string) {
  if (state === 'active') return 'Connected'
  if (state === 'activating') return 'Connecting'
  if (state === 'failed') return 'Failed'
  if (state === 'missing') return 'Not on server'
  if (state === 'unknown') return 'Unknown'
  return 'Stopped'
}

function formatDate(iso: string) {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString()
}

async function installCf() {
  installing.value = true
  pageError.value = ''
  try {
    await $fetch('/api/tunnels/install', { method: 'POST' })
    await refresh()
  } catch (e: unknown) {
    pageError.value = errMsg(e, 'cloudflared install failed')
  } finally {
    installing.value = false
  }
}

function openCreate() {
  form.email = ''
  form.token = ''
  createError.value = ''
  createOpen.value = true
}

function closeCreate() {
  if (creating.value) return
  createOpen.value = false
  form.token = ''
}

async function submitCreate() {
  createError.value = ''
  if (!form.email.trim() || !form.token.trim()) {
    createError.value = 'Enter the Cloudflare e-mail and the tunnel token'
    return
  }
  creating.value = true
  try {
    const r = await $fetch<{ state: string; log?: string }>('/api/tunnels', {
      method: 'POST',
      body: { email: form.email, token: form.token }
    })
    createOpen.value = false
    form.token = ''
    if (r.state !== 'active') {
      pageError.value = `Tunnel added but not connected yet (${stateLabel(r.state)}). Check the token and the logs.`
    } else {
      pageError.value = ''
    }
    await refresh()
  } catch (e: unknown) {
    createError.value = errMsg(e, 'Failed to add tunnel')
  } finally {
    creating.value = false
  }
}

async function restart(row: TunnelRow) {
  busyId.value = row.id
  pageError.value = ''
  try {
    await $fetch(`/api/tunnels/${row.id}/restart`, { method: 'POST' })
    await refresh()
  } catch (e: unknown) {
    pageError.value = errMsg(e, 'Failed to restart tunnel')
  } finally {
    busyId.value = null
  }
}

async function confirmDelete(row: TunnelRow) {
  if (!confirm(`Delete tunnel ${row.id} (${row.email})? Hostnames routed through it stop working.`)) return
  busyId.value = row.id
  pageError.value = ''
  try {
    await $fetch(`/api/tunnels/${row.id}`, { method: 'DELETE' })
    await refresh()
  } catch (e: unknown) {
    pageError.value = errMsg(e, 'Failed to delete tunnel')
  } finally {
    busyId.value = null
  }
}

async function loadLogs() {
  if (!logsFor.value) return
  logsLoading.value = true
  try {
    const r = await $fetch<{ log: string }>(`/api/tunnels/${logsFor.value.id}/logs`)
    logsText.value = r.log
  } catch (e: unknown) {
    logsText.value = errMsg(e, 'Failed to read logs')
  } finally {
    logsLoading.value = false
  }
}

function openLogs(row: TunnelRow) {
  logsFor.value = row
  logsText.value = ''
  void loadLogs()
}
</script>

<style scoped>
.header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 0.75rem;
  flex-wrap: wrap;
  gap: 0.75rem;
}
.page-desc {
  color: var(--muted);
  margin: 0 0 1rem;
  max-width: 52rem;
  line-height: 1.45;
}
.host-card {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
  margin-bottom: 1rem;
}
.table-wrap {
  overflow-x: auto;
}
.col-actions {
  text-align: right;
  white-space: nowrap;
}
.actions {
  display: inline-flex;
  gap: 0.35rem;
}
.meta {
  color: var(--muted);
  font-size: var(--text-xs);
}
.mono {
  font-family: var(--font-mono);
}
.hint {
  color: var(--muted);
  font-size: var(--text-xs);
  margin: 0.3rem 0 0;
}
.token-input {
  font-family: var(--font-mono);
  resize: vertical;
  word-break: break-all;
}
.modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 80;
  padding: 1rem;
}
.modal {
  width: min(520px, 100%);
  max-height: 90vh;
  overflow: auto;
}
.modal-wide {
  width: min(860px, 100%);
}
.modal h2 {
  margin: 0 0 1rem;
}
.field {
  margin-bottom: 0.9rem;
}
.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
  margin-top: 1rem;
}
.log-pre {
  margin: 0.5rem 0 0;
  max-height: 55vh;
  overflow: auto;
  padding: 0.6rem 0.75rem;
  background: var(--surface-elevated);
  border: 1px solid var(--border);
  border-radius: 8px;
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  white-space: pre-wrap;
  word-break: break-all;
}
</style>
