<template>
  <div v-if="open" class="modal-backdrop" @click.self="!saving && emit('close')">
    <div class="modal card env-modal" role="dialog" aria-labelledby="env-groups-title">
      <h2 id="env-groups-title">Env groups</h2>
      <p class="muted">
        Values are stored encrypted and never shown in the list. Services choose groups in
        <code>dpanel.yml</code> (<code>services.&lt;name&gt;.env</code>; the Node runtime uses group <code>app</code>).
        The repo <code>.env</code> is loaded on each deploy; groups override it.
        <NuxtLink v-if="isAdmin" to="/help/deploy#env">Help</NuxtLink>
      </p>

      <div v-if="loading" aria-busy="true" class="env-body">
        <span class="skeleton skeleton-line" style="width: 50%" />
        <span class="skeleton skeleton-block" style="height: 6rem" />
      </div>
      <div v-else-if="loadError" class="alert alert-error">{{ loadError }}</div>
      <div v-else class="env-body">
        <div class="env-toolbar">
          <select v-model="selected" class="select select-sm" aria-label="Env group">
            <option v-for="g in groups" :key="g.name" :value="g.name">
              {{ g.name }}{{ g.exists ? '' : ' (not created yet)' }}
            </option>
            <option v-if="!groups.length" value="app">app (new)</option>
          </select>
          <input v-model="newGroup" class="input input-sm" placeholder="new group name" />
          <button type="button" class="btn btn-ghost btn-sm" :disabled="!newGroupValid" @click="addGroup">
            Add group
          </button>
        </div>

        <p v-if="current?.usedBy.length" class="hint">Used by: {{ current.usedBy.join(', ') }}</p>
        <p v-else-if="current" class="hint">Not used by any service of the newest release.</p>

        <table v-if="current?.vars.length" class="table env-table">
          <tbody>
            <tr v-for="name in current.vars" :key="name">
              <td><code>{{ name }}</code></td>
              <td class="env-value">
                <code v-if="revealed[name] !== undefined" class="env-revealed">{{ revealed[name] }}</code>
                <span v-else class="muted">••••••</span>
              </td>
              <td class="col-actions">
                <button
                  v-if="revealed[name] === undefined"
                  type="button"
                  class="btn btn-ghost btn-sm"
                  :disabled="saving"
                  @click="reveal(name)"
                >
                  Reveal
                </button>
                <button v-else type="button" class="btn btn-ghost btn-sm" @click="hide(name)">Hide</button>
                <button
                  type="button"
                  class="btn btn-ghost btn-sm"
                  :class="{ 'env-marked': removeSet.has(name) }"
                  :disabled="saving"
                  @click="toggleRemove(name)"
                >
                  {{ removeSet.has(name) ? 'Undo remove' : 'Remove' }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-else-if="current" class="muted">No variables in this group.</p>

        <div class="field">
          <label class="label" for="env-add-text">Add or replace variables</label>
          <textarea
            id="env-add-text"
            v-model="text"
            class="input env-text"
            rows="5"
            spellcheck="false"
            autocomplete="off"
            placeholder="NAME=value&#10;OTHER_NAME=&quot;value with spaces&quot;"
          />
          <p class="hint">One NAME=value per line. Variables not listed here keep their value.</p>
        </div>

        <label class="checkbox-label">
          <input v-model="applyNow" type="checkbox" />
          Apply now (re-create the running release; otherwise at the next deploy)
        </label>
        <p v-if="saveError" class="alert alert-error">{{ saveError }}</p>
      </div>

      <div class="modal-actions">
        <button
          v-if="current?.exists && !current.usedBy.length"
          type="button"
          class="btn btn-danger btn-sm env-delete"
          :disabled="saving"
          @click="deleteGroup"
        >
          Delete group
        </button>
        <button type="button" class="btn btn-ghost" :disabled="saving" @click="emit('close')">Close</button>
        <button type="button" class="btn btn-primary" :disabled="saving || !dirty" @click="save">
          {{ saving ? 'Saving…' : 'Save' }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
const { isAdmin } = useAuthMe()
type EnvGroup = { name: string; exists: boolean; vars: string[]; usedBy: string[] }

/** Same rule as GROUP_NAME_RE in server/utils/runtime/manifest.ts. */
const GROUP_RE = /^[a-z][a-z0-9-]{0,30}$/

const props = defineProps<{ open: boolean; domain: string }>()
const emit = defineEmits<{
  close: []
  saved: [payload: { group: string; applied: boolean }]
}>()

const groups = ref<EnvGroup[]>([])
const selected = ref('app')
const newGroup = ref('')
const text = ref('')
const removeSet = ref(new Set<string>())
const revealed = ref<Record<string, string>>({})
const applyNow = ref(false)
const loading = ref(false)
const loadError = ref('')
const saving = ref(false)
const saveError = ref('')

const base = computed(() => `/api/websites/${encodeURIComponent(props.domain)}/env-groups`)
const current = computed<EnvGroup | null>(
  () => groups.value.find((g) => g.name === selected.value) ?? { name: selected.value, exists: false, vars: [], usedBy: [] }
)
const newGroupValid = computed(() => GROUP_RE.test(newGroup.value.trim()))
const dirty = computed(() => text.value.trim() !== '' || removeSet.value.size > 0)

function errorText(e: unknown, fallback: string): string {
  const err = e as { data?: { statusMessage?: string }; statusMessage?: string }
  return err.data?.statusMessage || err.statusMessage || fallback
}

function resetEdits() {
  text.value = ''
  removeSet.value = new Set()
  revealed.value = {}
  saveError.value = ''
}

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const res = await $fetch<{ groups: EnvGroup[] }>(base.value)
    groups.value = res.groups
    if (!groups.value.some((g) => g.name === selected.value)) {
      selected.value = groups.value[0]?.name ?? 'app'
    }
  } catch (e: unknown) {
    loadError.value = errorText(e, 'Could not load env groups')
  } finally {
    loading.value = false
  }
}

function addGroup() {
  const name = newGroup.value.trim()
  if (!GROUP_RE.test(name)) return
  if (!groups.value.some((g) => g.name === name)) {
    groups.value = [...groups.value, { name, exists: false, vars: [], usedBy: [] }]
  }
  selected.value = name
  newGroup.value = ''
}

function toggleRemove(name: string) {
  const next = new Set(removeSet.value)
  if (next.has(name)) next.delete(name)
  else next.add(name)
  removeSet.value = next
}

async function reveal(name: string) {
  saveError.value = ''
  try {
    const res = await $fetch<{ value: string }>(`${base.value}/${encodeURIComponent(selected.value)}/reveal`, {
      method: 'POST',
      body: { name }
    })
    revealed.value = { ...revealed.value, [name]: res.value }
  } catch (e: unknown) {
    saveError.value = errorText(e, 'Could not reveal value')
  }
}

function hide(name: string) {
  const next = { ...revealed.value }
  delete next[name]
  revealed.value = next
}

async function save() {
  saving.value = true
  saveError.value = ''
  const group = selected.value
  try {
    const res = await $fetch<{ applied: unknown }>(`${base.value}/${encodeURIComponent(group)}`, {
      method: 'PUT',
      body: {
        text: text.value.trim() ? text.value : undefined,
        remove: removeSet.value.size ? [...removeSet.value] : undefined,
        apply: applyNow.value
      }
    })
    resetEdits()
    await load()
    emit('saved', { group, applied: !!res.applied })
  } catch (e: unknown) {
    saveError.value = errorText(e, 'Could not save')
  } finally {
    saving.value = false
  }
}

async function deleteGroup() {
  const group = selected.value
  if (!import.meta.client || !confirm(`Delete env group "${group}" and all its values?`)) return
  saving.value = true
  saveError.value = ''
  try {
    await $fetch(`${base.value}/${encodeURIComponent(group)}`, { method: 'DELETE' })
    resetEdits()
    await load()
  } catch (e: unknown) {
    saveError.value = errorText(e, 'Could not delete group')
  } finally {
    saving.value = false
  }
}

watch(selected, () => resetEdits())

watch(
  () => [props.open, props.domain] as const,
  ([isOpen]) => {
    if (!isOpen) {
      resetEdits()
      return
    }
    applyNow.value = false
    void load()
  },
  { immediate: true }
)
</script>

<style scoped>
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
.env-modal {
  width: 100%;
  max-width: 640px;
  max-height: 90vh;
  overflow-y: auto;
}
.env-body {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}
.env-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  align-items: center;
}
.env-table code {
  word-break: break-all;
}
.env-value {
  max-width: 14rem;
}
.env-revealed {
  white-space: pre-wrap;
}
.env-marked {
  color: var(--danger);
}
.env-text {
  font-family: var(--font-mono);
  resize: vertical;
}
.env-delete {
  margin-right: auto;
}
.checkbox-label {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  cursor: pointer;
}
.checkbox-label input {
  width: auto;
}
.hint {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--muted);
}
.muted {
  color: var(--muted);
}
.col-actions {
  text-align: right;
  white-space: nowrap;
}
.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
  margin-top: 1rem;
}
</style>
