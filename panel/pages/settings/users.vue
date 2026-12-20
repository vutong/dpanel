<template>
  <div>
    <div class="header">
      <h1>Users</h1>
      <button type="button" class="btn btn-primary" @click="openCreate">+ Add user</button>
    </div>

    <p class="page-desc">
      Panel accounts. <strong>Owner</strong> (from install) and <strong>Admin</strong> can do everything.
      A <strong>User</strong> only sees the websites given below, with the chosen permissions per site. With
      <em>Database</em> a user works with that site's databases (created by an admin) and opens phpMyAdmin, seeing
      only those databases. Users cannot create databases or open Help; the dashboard only with <em>Dashboard</em>.
    </p>

    <PageAlert :message="msg" :success="ok" :alert-key="alertKey" @dismiss="clearAlert" />

    <div v-if="pending" class="card table-wrap" aria-busy="true">
      <table class="table">
        <thead>
          <tr>
            <th>E-mail</th>
            <th>Role</th>
            <th>Status</th>
            <th>Websites</th>
            <th class="col-actions">Action</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="n in 3" :key="n" aria-hidden="true">
            <td><span class="skeleton skeleton-line" style="width: 60%" /></td>
            <td><span class="skeleton skeleton-text" style="width: 4rem" /></td>
            <td><span class="skeleton skeleton-text" style="width: 4rem" /></td>
            <td><span class="skeleton skeleton-line" style="width: 50%" /></td>
            <td class="col-actions"><span class="skeleton skeleton-text" style="width: 4rem; margin-left: auto" /></td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-else class="card table-wrap">
      <table class="table">
        <thead>
          <tr>
            <th>E-mail</th>
            <th>Role</th>
            <th>Status</th>
            <th>Websites</th>
            <th class="col-actions">Action</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="data?.owner">
            <td>{{ data.owner.email }}</td>
            <td><span class="pill pill-accent">Owner</span></td>
            <td><span class="status-active">Active</span></td>
            <td class="muted">All</td>
            <td class="col-actions muted meta">Change with Set Password or <code>dpanel setpass</code></td>
          </tr>
          <tr v-for="u in users" :key="u.id">
            <td>
              {{ u.email }}
              <span v-if="u.id === data?.me.uid" class="meta">(you)</span>
            </td>
            <td>
              <span class="pill" :class="u.role === 'admin' ? 'pill-accent' : ''">{{ u.role === 'admin' ? 'Admin' : 'User' }}</span>
            </td>
            <td>
              <span :class="u.disabled ? 'status-inactive' : 'status-active'">{{ u.disabled ? 'Disabled' : 'Active' }}</span>
            </td>
            <td>
              <span v-if="u.role === 'admin'" class="muted">All</span>
              <span v-else-if="!Object.keys(u.sites).length" class="muted">None</span>
              <span v-else :title="Object.keys(u.sites).join(', ')">{{ Object.keys(u.sites).length }} site(s)</span>
              <span v-if="u.role === 'user' && u.dashboard" class="meta"> · Dashboard</span>
            </td>
            <td class="col-actions">
              <div class="actions">
                <IconButton icon="edit" title="Edit" @click="openEdit(u)" />
                <IconButton
                  icon="trash"
                  title="Delete"
                  variant="danger"
                  :disabled="u.id === data?.me.uid"
                  @click="removeUser(u)"
                />
              </div>
            </td>
          </tr>
          <tr v-if="!users.length">
            <td colspan="5" class="muted">No other users yet.</td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Create / edit modal -->
    <div v-if="formOpen" class="modal-backdrop" @click.self="closeForm">
      <div class="modal card" role="dialog" aria-labelledby="user-form-title">
        <h2 id="user-form-title">{{ editing ? 'Edit user' : 'Add user' }}</h2>

        <div class="form-grid">
          <div class="field">
            <label class="label" for="u-email">E-mail</label>
            <input id="u-email" v-model="form.email" class="input" type="email" autocomplete="off" />
          </div>
          <div class="field">
            <label class="label" for="u-pass">{{ editing ? 'New password' : 'Password' }}</label>
            <input
              id="u-pass"
              v-model="form.password"
              class="input"
              type="password"
              autocomplete="new-password"
              :placeholder="editing ? 'Leave empty to keep' : 'At least 8 characters'"
            />
          </div>
          <div class="field">
            <label class="label" for="u-role">Role</label>
            <select id="u-role" v-model="form.role" class="select" :disabled="editing?.id === data?.me.uid">
              <option value="user">User — chosen websites only</option>
              <option value="admin">Admin — everything</option>
            </select>
          </div>
          <div v-if="editing" class="field field-check">
            <label class="checkbox-label">
              <input v-model="form.disabled" type="checkbox" :disabled="editing.id === data?.me.uid" />
              Disabled (cannot sign in)
            </label>
          </div>
        </div>

        <div v-if="form.role === 'user'" class="perm-block">
          <h3>Panel</h3>
          <label class="checkbox-label">
            <input v-model="form.dashboard" type="checkbox" />
            Dashboard — summary and container stats of their websites
          </label>
          <h3>Websites &amp; permissions</h3>
          <div v-if="sitesPending" aria-busy="true">
            <span v-for="n in 3" :key="n" class="skeleton skeleton-row" style="display: block; margin: 0.35rem 0" />
          </div>
          <p v-else-if="!allSites.length" class="muted">No websites yet.</p>
          <div v-else class="table-wrap perm-wrap">
            <table class="table perm-table">
              <thead>
                <tr>
                  <th>Website</th>
                  <th v-for="p in PERMS" :key="p.id" class="perm-col" :title="p.hint">{{ p.label }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="d in allSites" :key="d">
                  <td class="perm-site">{{ d }}</td>
                  <td v-for="p in PERMS" :key="p.id" class="perm-col">
                    <input
                      type="checkbox"
                      :checked="hasPerm(d, p.id)"
                      :aria-label="`${p.label} on ${d}`"
                      @change="togglePerm(d, p.id, ($event.target as HTMLInputElement).checked)"
                    />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="hint">
            View: see the site and its logs · Deploy: deploy, rollback, suspend · Config: env groups, domains,
            integrations, API keys · Files: file manager, virus scan · Database: databases + phpMyAdmin · Delete:
            delete / restore the site.
          </p>
        </div>

        <p v-if="formError" class="alert alert-error">{{ formError }}</p>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" :disabled="saving" @click="closeForm">Cancel</button>
          <button type="button" class="btn btn-primary" :disabled="saving" @click="save">
            {{ saving ? 'Saving…' : 'Save' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { SitePerm } from '~/composables/useAuthMe'

type PanelUser = {
  id: string
  email: string
  role: 'admin' | 'user'
  disabled: boolean
  sites: Record<string, SitePerm[]>
  dashboard?: boolean
  createdAt: string
  updatedAt: string
}

type UsersResponse = {
  me: { uid: string; role: string }
  owner: { email: string } | null
  users: PanelUser[]
}

const PERMS: { id: SitePerm; label: string; hint: string }[] = [
  { id: 'view', label: 'View', hint: 'See the site, status and logs' },
  { id: 'deploy', label: 'Deploy', hint: 'Deploy, rollback, apply, suspend, fix permissions' },
  { id: 'config', label: 'Config', hint: 'Env groups, public domains, integrations, API keys, change runtime' },
  { id: 'files', label: 'Files', hint: 'File manager and virus scan' },
  { id: 'database', label: 'Database', hint: "This site's databases and phpMyAdmin" },
  { id: 'delete', label: 'Delete', hint: 'Delete / restore the website' }
]

const { msg, ok, alertKey, showAlert, clearAlert } = usePageAlert()
const { data, pending, refresh } = useFetch<UsersResponse>('/api/users')
const users = computed(() => data.value?.users ?? [])

const { data: sitesData, pending: sitesPending } = useFetch<{ sites: { domain: string }[] }>('/api/websites')
const allSites = computed(() => (sitesData.value?.sites ?? []).map((s) => s.domain).sort())

const formOpen = ref(false)
const editing = ref<PanelUser | null>(null)
const saving = ref(false)
const formError = ref('')
const form = reactive({
  email: '',
  password: '',
  role: 'user' as 'admin' | 'user',
  disabled: false,
  dashboard: false,
  sites: {} as Record<string, SitePerm[]>
})

function errMsg(e: unknown, fallback: string) {
  const err = e as { data?: { statusMessage?: string }; statusMessage?: string }
  return err.data?.statusMessage || err.statusMessage || fallback
}

function openCreate() {
  editing.value = null
  Object.assign(form, { email: '', password: '', role: 'user', disabled: false, dashboard: false, sites: {} })
  formError.value = ''
  formOpen.value = true
}

function openEdit(u: PanelUser) {
  editing.value = u
  Object.assign(form, {
    email: u.email,
    password: '',
    role: u.role,
    disabled: u.disabled,
    dashboard: !!u.dashboard,
    sites: JSON.parse(JSON.stringify(u.sites || {}))
  })
  formError.value = ''
  formOpen.value = true
}

function closeForm() {
  if (saving.value) return
  formOpen.value = false
  form.password = ''
}

function hasPerm(domain: string, perm: SitePerm) {
  return !!form.sites[domain]?.includes(perm)
}

/** Any permission implies View; removing View removes the site. */
function togglePerm(domain: string, perm: SitePerm, on: boolean) {
  const set = new Set(form.sites[domain] || [])
  if (on) {
    set.add(perm)
    set.add('view')
  } else if (perm === 'view') {
    set.clear()
  } else {
    set.delete(perm)
  }
  if (set.size) form.sites[domain] = PERMS.map((p) => p.id).filter((p) => set.has(p))
  else delete form.sites[domain]
}

async function save() {
  formError.value = ''
  if (!form.email.trim()) {
    formError.value = 'Enter an e-mail'
    return
  }
  if (!editing.value && form.password.length < 8) {
    formError.value = 'Password must be at least 8 characters'
    return
  }
  saving.value = true
  try {
    const body: Record<string, unknown> = {
      email: form.email,
      role: form.role,
      sites: form.role === 'user' ? form.sites : {},
      dashboard: form.role === 'user' && form.dashboard
    }
    if (form.password) body.password = form.password
    if (editing.value) {
      body.disabled = form.disabled
      await $fetch(`/api/users/${encodeURIComponent(editing.value.id)}`, { method: 'PATCH', body })
      showAlert('User updated', true)
    } else {
      await $fetch('/api/users', { method: 'POST', body })
      showAlert('User added', true)
    }
    formOpen.value = false
    form.password = ''
    await refresh()
  } catch (e: unknown) {
    formError.value = errMsg(e, 'Could not save user')
  } finally {
    saving.value = false
  }
}

async function removeUser(u: PanelUser) {
  if (!confirm(`Delete user ${u.email}? They are signed out at once.`)) return
  try {
    await $fetch(`/api/users/${encodeURIComponent(u.id)}`, { method: 'DELETE' })
    showAlert('User deleted', true)
    await refresh()
  } catch (e: unknown) {
    showAlert(errMsg(e, 'Could not delete user'), false)
  }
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
  width: min(760px, 100%);
  max-height: 90vh;
  overflow: auto;
}
.modal h2 {
  margin: 0 0 1rem;
}
.form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
  gap: 0 1rem;
}
.field {
  margin-bottom: 0.9rem;
}
.field-check {
  display: flex;
  align-items: flex-end;
}
.checkbox-label {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  cursor: pointer;
}
.perm-block h3 {
  margin: 0.25rem 0 0.5rem;
  font-size: var(--text-md);
}
.perm-wrap {
  max-height: 40vh;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 8px;
}
.perm-table {
  margin: 0;
}
.perm-col {
  text-align: center;
  width: 4.5rem;
}
.perm-site {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  word-break: break-all;
}
.hint {
  color: var(--muted);
  font-size: var(--text-xs);
  margin: 0.5rem 0 0;
  line-height: 1.5;
}
.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
  margin-top: 1rem;
}
</style>
