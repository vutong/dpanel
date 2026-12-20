<template>
  <div>
    <div class="header">
      <div>
        <h1>Databases</h1>
      </div>
      <div class="header-actions">
        <button type="button" class="btn btn-ghost" :disabled="uploading" @click="pickFile">
          <AppIcon name="upload" :size="16" /> Import database
        </button>
        <NuxtLink v-if="isAdmin" to="/databases/create" class="btn btn-primary">+ Create database</NuxtLink>
      </div>
      <input
        ref="fileInput"
        type="file"
        accept=".sql,.gz,application/sql,application/gzip"
        class="file-input"
        @change="onFilePicked"
      />
    </div>

    <div v-if="listLoading" class="card table-wrap" aria-busy="true">
      <table class="table">
        <thead>
          <tr>
            <th>Database</th>
            <th>User</th>
            <th>Website</th>
            <th class="col-actions">Actions</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="n in 5" :key="n" aria-hidden="true">
            <td><span class="skeleton skeleton-line" style="width: 55%" /></td>
            <td><span class="skeleton skeleton-line" style="width: 45%" /></td>
            <td><span class="skeleton skeleton-line" style="width: 60%" /></td>
            <td class="col-actions">
              <span class="skeleton skeleton-text" style="width: 3.5rem; margin-left: auto" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-else-if="!databases.length" class="card muted">
      No user databases yet.
      <NuxtLink v-if="isAdmin" to="/databases/create">Create a database</NuxtLink>
    </div>
    <div v-else class="card table-wrap">
      <table class="table">
        <thead>
          <tr>
            <th>Database</th>
            <th>User</th>
            <th>Website</th>
            <th class="col-actions">Actions</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="db in databases" :key="db.name">
            <td><strong>{{ db.name }}</strong></td>
            <td><code>{{ db.user }}</code></td>
            <td>
              <NuxtLink
                v-if="db.siteDomain"
                :to="`/websites/${encodeURIComponent(db.siteDomain)}`"
                class="site-link"
              >
                {{ db.siteDomain }}
              </NuxtLink>
              <span v-else class="muted">—</span>
            </td>
            <td class="col-actions">
              <div class="action-btns">
                <IconButton
                  icon="lock"
                  title="Reset password"
                  :disabled="!!busy"
                  :busy="busy === db.name"
                  @click="openModify(db)"
                />
                <IconButton
                  icon="trash"
                  title="Delete database"
                  variant="danger"
                  :disabled="!!busy"
                  :busy="busy === db.name"
                  @click="openDelete(db)"
                />
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <PageAlert :message="msg" :success="ok" :alert-key="alertKey" @dismiss="clearAlert" />

    <h2 class="section-title">Uploaded SQL files</h2>
    <div v-if="filesLoading" class="card table-wrap" aria-busy="true">
      <table class="table">
        <thead>
          <tr>
            <th>File</th>
            <th>Size</th>
            <th>Status</th>
            <th class="col-actions">Actions</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="n in 2" :key="n" aria-hidden="true">
            <td><span class="skeleton skeleton-line" style="width: 60%" /></td>
            <td><span class="skeleton skeleton-line" style="width: 40%" /></td>
            <td><span class="skeleton skeleton-line" style="width: 50%" /></td>
            <td class="col-actions">
              <span class="skeleton skeleton-text" style="width: 5rem; margin-left: auto" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-else-if="!importFiles.length" class="card muted">
      No uploaded files. Use <strong>Import database</strong> to upload a <code>.sql</code> or
      <code>.sql.gz</code> dump.
    </div>
    <div v-else class="card table-wrap">
      <table class="table">
        <thead>
          <tr>
            <th>File</th>
            <th>Size</th>
            <th>Status</th>
            <th class="col-actions">Actions</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="f in importFiles" :key="f.id">
            <td>
              <strong class="file-name">{{ f.name }}</strong>
              <div class="meta">{{ formatDate(f.completedAt || f.createdAt) }}</div>
            </td>
            <td>{{ formatBytes(f.size) }}</td>
            <td class="col-status">
              <template v-if="f.status === 'uploading'">
                <span class="pill pill-warn">Incomplete {{ pct(f.received, f.size) }}%</span>
              </template>
              <template v-else-if="f.import?.status === 'running'">
                <span class="badge badge-pending">Importing → {{ f.import.database }}</span>
                <div class="progress" :title="`${pct(f.import.bytesRead, f.size)}%`">
                  <div class="progress-fill" :style="{ width: `${pct(f.import.bytesRead, f.size)}%` }" />
                </div>
                <div class="meta">
                  {{ formatBytes(f.import.bytesRead || 0) }} / {{ formatBytes(f.size) }}
                </div>
              </template>
              <template v-else-if="f.import?.status === 'ok'">
                <span class="pill pill-ok">Imported → {{ f.import.database }}</span>
                <div class="meta">{{ formatDate(f.import.finishedAt) }}</div>
              </template>
              <template v-else-if="f.import">
                <span class="pill pill-err">
                  {{ f.import.status === 'cancelled' ? 'Cancelled' : 'Failed' }} → {{ f.import.database }}
                </span>
                <div v-if="f.import.error" class="meta err-text">{{ f.import.error }}</div>
              </template>
              <span v-else class="status-active">Ready</span>
            </td>
            <td class="col-actions">
              <div class="action-btns">
                <IconButton
                  v-if="f.status === 'ready' && f.import?.status !== 'running'"
                  icon="database"
                  title="Import into database"
                  :disabled="!!fileBusy || anyImportRunning"
                  @click="openImport(f)"
                />
                <IconButton
                  v-if="f.import?.status === 'running'"
                  icon="x"
                  title="Cancel import"
                  variant="danger"
                  :disabled="!!fileBusy"
                  @click="cancelImport(f)"
                />
                <IconButton
                  v-if="f.import"
                  icon="eye"
                  title="View import log"
                  @click="openLog(f)"
                />
                <IconButton
                  icon="trash"
                  title="Delete file"
                  variant="danger"
                  :disabled="!!fileBusy || f.import?.status === 'running' || uploadTarget?.id === f.id"
                  @click="openFileDelete(f)"
                />
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Upload confirm / progress -->
    <div v-if="pickedFile" class="modal-backdrop" @click.self="closeUpload">
      <div class="modal card" role="dialog" aria-labelledby="upload-title">
        <h2 id="upload-title">Upload SQL file</h2>
        <p class="muted">
          <strong class="file-name">{{ pickedFile.name }}</strong> — {{ formatBytes(pickedFile.size) }}
        </p>
        <template v-if="uploading || uploadDone">
          <div class="progress progress-lg">
            <div class="progress-fill" :style="{ width: `${pct(uploadedBytes, pickedFile.size)}%` }" />
          </div>
          <p class="meta">
            {{ formatBytes(uploadedBytes) }} / {{ formatBytes(pickedFile.size) }}
            ({{ pct(uploadedBytes, pickedFile.size) }}%)
            <template v-if="uploadSpeed && uploading"> · {{ formatBytes(uploadSpeed) }}/s</template>
          </p>
          <p v-if="uploadDone" class="alert alert-info">Upload complete. Use Import to load it into a database.</p>
          <p v-else class="hint">Keep this tab open until the upload finishes.</p>
        </template>
        <p v-else class="hint">
          The file is uploaded in {{ formatBytes(chunkSize) }} chunks and stored on the server
          (<code>data/db-imports/</code>). After it is uploaded you can import it into any database.
        </p>
        <p v-if="uploadError" class="alert alert-error">{{ uploadError }}</p>
        <div class="modal-actions">
          <button v-if="uploading" type="button" class="btn btn-ghost" @click="abortUpload">
            Stop upload
          </button>
          <button v-else type="button" class="btn btn-ghost" @click="closeUpload">
            {{ uploadDone ? 'Close' : 'Cancel' }}
          </button>
          <button
            v-if="!uploading && !uploadDone"
            type="button"
            class="btn btn-primary"
            @click="startUpload"
          >
            {{ uploadError ? 'Retry upload' : 'Upload' }}
          </button>
        </div>
      </div>
    </div>

    <!-- Import into database -->
    <div v-if="importTarget" class="modal-backdrop" @click.self="closeImport">
      <div class="modal card" role="dialog" aria-labelledby="import-title">
        <h2 id="import-title">Import into database</h2>
        <p class="muted">
          File <strong class="file-name">{{ importTarget.name }}</strong> ({{ formatBytes(importTarget.size) }})
        </p>
        <div class="field">
          <label class="label" for="import-db">Database</label>
          <select id="import-db" v-model="importDb" class="select" :disabled="listLoading">
            <option value="" disabled>{{ listLoading ? 'Loading…' : 'Select a database' }}</option>
            <option v-for="db in databases" :key="db.name" :value="db.name">
              {{ db.name }}{{ db.siteDomain ? ` — ${db.siteDomain}` : '' }}
            </option>
          </select>
        </div>
        <p v-if="importDb" class="cmd"><code>mariadb -u root {{ importDb }} &lt; {{ importTarget.name }}</code></p>
        <p class="hint">
          Runs on the server in the background — you can leave this page. Tables in the dump replace
          tables with the same name (if the dump has <code>DROP TABLE</code>). Large dumps can take a long time.
        </p>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" :disabled="!!fileBusy" @click="closeImport">Cancel</button>
          <button
            type="button"
            class="btn btn-primary"
            :disabled="!importDb || !!fileBusy"
            @click="confirmImport"
          >
            {{ fileBusy === importTarget.id ? 'Starting…' : 'Import' }}
          </button>
        </div>
      </div>
    </div>

    <!-- Delete uploaded file -->
    <div v-if="fileDeleteTarget" class="modal-backdrop" @click.self="closeFileDelete">
      <div class="modal card" role="dialog" aria-labelledby="file-delete-title">
        <h2 id="file-delete-title">Delete uploaded file</h2>
        <p class="muted">
          Remove <strong class="file-name">{{ fileDeleteTarget.name }}</strong>
          ({{ formatBytes(fileDeleteTarget.size) }}) from the server. Databases are not touched.
        </p>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" :disabled="!!fileBusy" @click="closeFileDelete">
            Cancel
          </button>
          <button type="button" class="btn btn-danger" :disabled="!!fileBusy" @click="confirmFileDelete">
            {{ fileBusy === fileDeleteTarget.id ? 'Deleting…' : 'Delete file' }}
          </button>
        </div>
      </div>
    </div>

    <!-- Import log -->
    <div v-if="logTarget" class="modal-backdrop" @click.self="logTarget = null">
      <div class="modal modal-wide card" role="dialog" aria-labelledby="log-title">
        <h2 id="log-title">Import log</h2>
        <p class="muted"><strong class="file-name">{{ logTarget.name }}</strong></p>
        <div v-if="logLoading" aria-busy="true">
          <span v-for="n in 4" :key="n" class="skeleton skeleton-line" style="margin-bottom: 0.5rem" />
        </div>
        <pre v-else class="log">{{ logText || 'No output.' }}</pre>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" :disabled="logLoading" @click="loadLog">Refresh</button>
          <button type="button" class="btn btn-primary" @click="logTarget = null">Close</button>
        </div>
      </div>
    </div>

    <div v-if="modifyTarget" class="modal-backdrop" @click.self="closeModify">
      <div class="modal card" role="dialog" aria-labelledby="modify-title">
        <h2 id="modify-title">Reset password</h2>
        <p class="muted">
          Database <strong>{{ modifyTarget.name }}</strong> — user <code>{{ modifyTarget.user }}</code>
        </p>
        <div v-if="modifyPhase === 'confirm'" class="field">
          <label class="label">New password (optional)</label>
          <div class="input-wrap">
            <input
              v-model="modifyPassword"
              class="input input-with-actions"
              :type="showModifyPassword ? 'text' : 'password'"
              placeholder="Leave empty to auto-generate"
              autocomplete="new-password"
            />
            <div class="input-actions">
              <button
                type="button"
                class="input-action"
                :title="showModifyPassword ? 'Hide password' : 'Show password'"
                :aria-label="showModifyPassword ? 'Hide password' : 'Show password'"
                @click="showModifyPassword = !showModifyPassword"
              >
                <AppIcon :name="showModifyPassword ? 'eye-off' : 'eye'" :size="16" />
              </button>
              <button
                type="button"
                class="input-action"
                title="Generate password"
                aria-label="Generate password"
                @click="generateModifyPassword"
              >
                <AppIcon name="sparkles" :size="16" />
              </button>
            </div>
          </div>
        </div>
        <div v-else-if="modifyResult" class="creds">
          <p><strong>User:</strong> {{ modifyResult.user }}</p>
          <p><strong>Password:</strong> <code>{{ modifyResult.password }}</code></p>
          <p class="hint">Save this password — it will not be shown again after you close.</p>
        </div>
        <p v-else class="alert alert-info">Resetting password…</p>
        <div class="modal-actions">
          <button
            v-if="modifyPhase === 'confirm'"
            type="button"
            class="btn btn-ghost"
            @click="closeModify"
          >
            Cancel
          </button>
          <button v-else type="button" class="btn btn-primary" @click="closeModify">Close</button>
          <button
            v-if="modifyPhase === 'confirm'"
            type="button"
            class="btn btn-primary"
            :disabled="!!busy"
            @click="confirmModify"
          >
            Reset password
          </button>
        </div>
      </div>
    </div>

    <div v-if="deleteTarget" class="modal-backdrop" @click.self="closeDelete">
      <div class="modal card" role="dialog" aria-labelledby="delete-db-title">
        <h2 id="delete-db-title">Delete database</h2>
        <p class="muted">
          Remove <strong>{{ deleteTarget.name }}</strong> and MariaDB user <code>{{ deleteTarget.user }}</code>.
        </p>
        <p class="hint">This permanently deletes the database and user. It cannot be undone.</p>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" :disabled="!!busy" @click="closeDelete">
            Cancel
          </button>
          <button
            type="button"
            class="btn btn-danger"
            :disabled="!!busy"
            @click="confirmDelete"
          >
            {{ busy === deleteTarget.name ? 'Deleting…' : 'Delete database' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
const { isAdmin } = useAuthMe()
type DatabaseRow = {
  name: string
  user: string
  siteDomain?: string | null
  createdAt?: string | null
}

const { data, pending, refresh } = useFetch<{ databases: DatabaseRow[] }>('/api/databases')
const databases = computed(() => data.value?.databases ?? [])
const listLoading = computed(() => pending.value)

const modifyTarget = ref<DatabaseRow | null>(null)
const modifyPhase = ref<'confirm' | 'done'>('confirm')
const modifyPassword = ref('')
const showModifyPassword = ref(false)
const modifyResult = ref<{ user: string; password: string } | null>(null)
const deleteTarget = ref<DatabaseRow | null>(null)
const busy = ref('')
const { msg, ok, alertKey, clearAlert, showAlert } = usePageAlert()

// ── Import database: uploaded SQL files ─────────────────────────────────────
type ImportRun = {
  status: 'running' | 'ok' | 'error' | 'cancelled'
  database: string
  startedAt: string
  finishedAt?: string | null
  error?: string | null
  bytesRead?: number | null
}
type ImportFile = {
  id: string
  name: string
  size: number
  received: number
  status: 'uploading' | 'ready'
  createdAt: string
  completedAt?: string | null
  import: ImportRun | null
}
type ImportList = { files: ImportFile[]; chunkSize: number }

const {
  data: importsData,
  pending: filesPending,
  refresh: refreshImports
} = useFetch<ImportList>('/api/databases/imports')
const importFiles = computed(() => importsData.value?.files ?? [])
const filesLoading = computed(() => filesPending.value)
const chunkSize = computed(() => importsData.value?.chunkSize || 16 * 1024 * 1024)
const anyImportRunning = computed(() => importFiles.value.some((f) => f.import?.status === 'running'))
const fileBusy = ref('')

function errMessage(e: unknown, fallback: string): string {
  const err = e as { data?: { statusMessage?: string; message?: string }; statusMessage?: string }
  return err?.data?.statusMessage || err?.data?.message || err?.statusMessage || fallback
}

function pct(n: number | null | undefined, total: number): number {
  if (!total || !n) return 0
  return Math.min(100, Math.floor((n / total) * 100))
}

function formatDate(v?: string | null): string {
  if (!v) return ''
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString()
}

/** Background poll while an import runs (keeps current rows — no skeleton flash). */
let pollTimer: ReturnType<typeof setInterval> | null = null
async function pollImports() {
  try {
    importsData.value = await $fetch<ImportList>('/api/databases/imports')
  } catch {
    /* keep last data */
  }
}
watch(
  anyImportRunning,
  (running) => {
    if (!import.meta.client) return
    if (running && !pollTimer) pollTimer = setInterval(pollImports, 3000)
    if (!running && pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
  },
  { immediate: true }
)
onBeforeUnmount(() => {
  if (pollTimer) clearInterval(pollTimer)
  if (currentXhr) currentXhr.abort()
})

// Upload (chunked, resumable for the same name + size)
const fileInput = ref<HTMLInputElement | null>(null)
const pickedFile = ref<File | null>(null)
const uploadTarget = ref<{ id: string } | null>(null)
const uploading = ref(false)
const uploadDone = ref(false)
const uploadError = ref('')
const uploadedBytes = ref(0)
const uploadSpeed = ref(0)
let currentXhr: XMLHttpRequest | null = null
let uploadAborted = false

function pickFile() {
  if (uploading.value) return
  if (fileInput.value) {
    fileInput.value.value = ''
    fileInput.value.click()
  }
}

function onFilePicked(ev: Event) {
  const file = (ev.target as HTMLInputElement).files?.[0]
  if (!file) return
  if (!/\.(sql|sql\.gz|gz)$/i.test(file.name)) {
    showAlert('Only .sql or .sql.gz files can be imported', false)
    return
  }
  clearAlert()
  pickedFile.value = file
  uploadTarget.value = null
  uploadDone.value = false
  uploadError.value = ''
  uploadedBytes.value = 0
  uploadSpeed.value = 0
}

function closeUpload() {
  if (uploading.value) return
  pickedFile.value = null
  uploadTarget.value = null
}

function abortUpload() {
  uploadAborted = true
  currentXhr?.abort()
}

function sendChunk(id: string, offset: number, blob: Blob): Promise<number> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    currentXhr = xhr
    xhr.open('PUT', `/api/databases/imports/${id}/chunk?offset=${offset}`)
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.upload.onprogress = (e) => {
      uploadedBytes.value = offset + e.loaded
    }
    xhr.onload = () => {
      currentXhr = null
      let body: { received?: number; statusMessage?: string; message?: string } = {}
      try {
        body = JSON.parse(xhr.responseText || '{}')
      } catch {
        /* non-JSON (nginx error page) */
      }
      if (xhr.status >= 200 && xhr.status < 300 && typeof body.received === 'number') {
        resolve(body.received)
      } else {
        const err = new Error(body.statusMessage || body.message || `HTTP ${xhr.status}`) as Error & {
          status?: number
        }
        err.status = xhr.status
        reject(err)
      }
    }
    xhr.onerror = () => {
      currentXhr = null
      reject(new Error('Network error'))
    }
    xhr.onabort = () => {
      currentXhr = null
      reject(new Error('Upload stopped'))
    }
    xhr.send(blob)
  })
}

async function startUpload() {
  const file = pickedFile.value
  if (!file || uploading.value) return
  uploading.value = true
  uploadAborted = false
  uploadError.value = ''
  try {
    const init = await $fetch<{ id: string; received: number; chunkSize: number }>(
      '/api/databases/imports',
      { method: 'POST', body: { name: file.name, size: file.size } }
    )
    uploadTarget.value = { id: init.id }
    await refreshImports()
    const size = init.chunkSize || chunkSize.value
    let offset = init.received || 0
    uploadedBytes.value = offset
    let t0 = performance.now()
    let b0 = offset
    while (offset < file.size) {
      if (uploadAborted) throw new Error('Upload stopped — upload the same file again to resume')
      const end = Math.min(offset + size, file.size)
      let attempt = 0
      for (;;) {
        try {
          offset = await sendChunk(init.id, offset, file.slice(offset, end))
          break
        } catch (e: unknown) {
          if (uploadAborted) throw new Error('Upload stopped — upload the same file again to resume')
          const status = (e as { status?: number }).status || 0
          attempt += 1
          if (attempt >= 4 || (status >= 400 && status < 500 && status !== 409)) throw e
          // Network blip / 5xx / offset mismatch: ask the server where it is, then retry.
          await new Promise((r) => setTimeout(r, 1500 * attempt))
          const again = await $fetch<{ received: number }>('/api/databases/imports', {
            method: 'POST',
            body: { name: file.name, size: file.size }
          })
          offset = again.received || 0
          if (offset >= end) break
        }
      }
      uploadedBytes.value = offset
      const now = performance.now()
      if (now - t0 > 1000) {
        uploadSpeed.value = ((offset - b0) * 1000) / (now - t0)
        t0 = now
        b0 = offset
      }
    }
    await $fetch(`/api/databases/imports/${init.id}/complete`, { method: 'POST' })
    uploadDone.value = true
    uploadTarget.value = null
    await refreshImports()
  } catch (e: unknown) {
    uploadError.value = e instanceof Error && !(e as { data?: unknown }).data
      ? e.message
      : errMessage(e, 'Upload failed')
    uploadTarget.value = null
    await refreshImports()
  } finally {
    uploading.value = false
  }
}

// Import
const importTarget = ref<ImportFile | null>(null)
const importDb = ref('')

function openImport(f: ImportFile) {
  importTarget.value = f
  importDb.value = f.import?.database && databases.value.some((d) => d.name === f.import?.database)
    ? f.import.database
    : ''
  clearAlert()
}

function closeImport() {
  if (fileBusy.value) return
  importTarget.value = null
}

async function confirmImport() {
  const f = importTarget.value
  if (!f || !importDb.value) return
  fileBusy.value = f.id
  try {
    await $fetch(`/api/databases/imports/${f.id}/import`, {
      method: 'POST',
      body: { database: importDb.value }
    })
    showAlert(`Import of ${f.name} into ${importDb.value} started`, true)
    importTarget.value = null
    await refreshImports()
  } catch (e: unknown) {
    showAlert(errMessage(e, 'Failed to start import'), false)
  } finally {
    fileBusy.value = ''
  }
}

async function cancelImport(f: ImportFile) {
  fileBusy.value = f.id
  try {
    await $fetch(`/api/databases/imports/${f.id}/cancel`, { method: 'POST' })
    showAlert(`Import of ${f.name} cancelled`, true)
    await refreshImports()
  } catch (e: unknown) {
    showAlert(errMessage(e, 'Failed to cancel import'), false)
  } finally {
    fileBusy.value = ''
  }
}

// Delete uploaded file
const fileDeleteTarget = ref<ImportFile | null>(null)

function openFileDelete(f: ImportFile) {
  fileDeleteTarget.value = f
  clearAlert()
}

function closeFileDelete() {
  if (fileBusy.value) return
  fileDeleteTarget.value = null
}

async function confirmFileDelete() {
  const f = fileDeleteTarget.value
  if (!f) return
  fileBusy.value = f.id
  try {
    await $fetch(`/api/databases/imports/${f.id}`, { method: 'DELETE' })
    showAlert(`Deleted ${f.name}`, true)
    fileDeleteTarget.value = null
    await refreshImports()
  } catch (e: unknown) {
    showAlert(errMessage(e, 'Delete failed'), false)
  } finally {
    fileBusy.value = ''
  }
}

// Import log
const logTarget = ref<ImportFile | null>(null)
const logText = ref('')
const logLoading = ref(false)

async function loadLog() {
  const f = logTarget.value
  if (!f) return
  logLoading.value = true
  try {
    const res = await $fetch<{ log: string }>(`/api/databases/imports/${f.id}/log`)
    logText.value = res.log
  } catch (e: unknown) {
    logText.value = errMessage(e, 'Failed to load log')
  } finally {
    logLoading.value = false
  }
}

function openLog(f: ImportFile) {
  logTarget.value = f
  logText.value = ''
  void loadLog()
}

function openModify(db: DatabaseRow) {
  modifyTarget.value = db
  modifyPhase.value = 'confirm'
  modifyPassword.value = ''
  showModifyPassword.value = false
  modifyResult.value = null
  clearAlert()
}

function generateModifyPassword() {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  const length = 16
  const maxUnbiased = 256 - (256 % chars.length)
  let out = ''
  while (out.length < length) {
    const bytes = new Uint8Array(length - out.length)
    crypto.getRandomValues(bytes)
    for (const b of bytes) {
      if (b >= maxUnbiased) continue
      out += chars[b % chars.length]
      if (out.length === length) break
    }
  }
  modifyPassword.value = out
  showModifyPassword.value = true
}

function closeModify() {
  modifyTarget.value = null
  modifyPhase.value = 'confirm'
  modifyResult.value = null
}

async function confirmModify() {
  const db = modifyTarget.value
  if (!db || modifyPhase.value !== 'confirm') return

  busy.value = db.name
  clearAlert()
  try {
    const res = await $fetch<{ user: string; password: string }>(
      `/api/databases/${encodeURIComponent(db.name)}/modify`,
      {
        method: 'POST',
        body: {
          user: db.user,
          password: modifyPassword.value.trim() || undefined
        }
      }
    )
    modifyPhase.value = 'done'
    modifyResult.value = { user: res.user, password: res.password }
    clearAlert()
    await refresh()
  } catch (e: unknown) {
    const err = e as { data?: { statusMessage?: string }; statusMessage?: string }
    showAlert(err.data?.statusMessage || err.statusMessage || 'Failed to reset password', false)
  } finally {
    busy.value = ''
  }
}

function openDelete(db: DatabaseRow) {
  deleteTarget.value = db
  clearAlert()
}

function closeDelete() {
  if (busy.value) return
  deleteTarget.value = null
}

async function confirmDelete() {
  const db = deleteTarget.value
  if (!db) return

  busy.value = db.name
  clearAlert()
  try {
    const res = await $fetch<{ ok: boolean; name: string; droppedUser?: string | null }>(
      `/api/databases/${encodeURIComponent(db.name)}`,
      { method: 'DELETE', query: { user: db.user } }
    )
    showAlert(
      res.droppedUser
        ? `Deleted database ${res.name} and user ${res.droppedUser}`
        : `Deleted database ${res.name}`,
      true
    )
    deleteTarget.value = null
    await refresh()
  } catch (e: unknown) {
    const err = e as { data?: { statusMessage?: string }; statusMessage?: string }
    showAlert(err.data?.statusMessage || err.statusMessage || 'Delete failed', false)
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
.header-actions {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
}
.header-actions .btn {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
}
.file-input { display: none; }
.section-title {
  margin: 1.75rem 0 0.75rem;
}
.file-name { word-break: break-all; }
.meta {
  font-size: var(--text-xs);
  color: var(--muted);
  margin-top: 0.25rem;
}
.err-text {
  color: var(--danger);
  max-width: 22rem;
  white-space: normal;
}
.col-status { min-width: 12rem; }
.progress {
  height: 0.4rem;
  width: 100%;
  max-width: 14rem;
  margin-top: 0.4rem;
  border-radius: 999px;
  background: var(--surface-2);
  overflow: hidden;
}
.progress-lg {
  max-width: none;
  height: 0.55rem;
  margin: 0.75rem 0 0.25rem;
}
.progress-fill {
  height: 100%;
  background: var(--accent);
  border-radius: 999px;
  transition: width 0.3s ease;
}
.cmd {
  margin: 0.75rem 0 0;
  padding: 0.5rem 0.65rem;
  border-radius: 6px;
  background: var(--bg-subtle);
  word-break: break-all;
}
.cmd code { color: var(--text); font-family: var(--font-mono); }
.modal-wide { max-width: 760px; }
.log {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  background: var(--bg-subtle);
  border-radius: 6px;
  padding: 0.75rem;
  max-height: 55vh;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  margin: 0;
}
.muted { color: var(--muted); }
.muted a { margin-left: 0.35rem; }
.table-wrap { overflow-x: auto; }
.col-actions {
  text-align: right;
  white-space: nowrap;
  overflow: visible;
}
.action-btns {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  justify-content: flex-end;
  overflow: visible;
}
code { font-size: 0.88rem; color: var(--muted); }
.site-link {
  color: var(--accent);
  text-decoration: none;
  font-size: 0.9rem;
}
.site-link:hover { text-decoration: underline; }
.modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.55);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 100;
  padding: 1rem;
}
.modal {
  width: 100%;
  max-width: 440px;
}
.modal h2 {
  margin-bottom: 0.75rem;
  font-size: 1.15rem;
}
.hint {
  font-size: 0.8rem;
  color: var(--muted);
  margin: 0.75rem 0 1rem;
  line-height: 1.45;
}
.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
  margin-top: 1rem;
}
.input-wrap {
  position: relative;
}
.input-with-actions {
  padding-right: 4.75rem;
}
.input-actions {
  position: absolute;
  right: 0.35rem;
  top: 50%;
  transform: translateY(-50%);
  display: flex;
  align-items: center;
  gap: 0.1rem;
}
.input-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.85rem;
  height: 1.85rem;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}
.input-action:hover {
  color: var(--accent);
  background: var(--accent-muted);
}
.creds p { margin-bottom: 0.5rem; }
.creds code {
  word-break: break-all;
  color: var(--text);
}
</style>
