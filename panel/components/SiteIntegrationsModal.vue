<template>
  <div v-if="open" class="modal-backdrop" @click.self="!busy && emit('close')">
    <div class="modal card int-modal" role="dialog" aria-labelledby="int-title">
      <h2 id="int-title">Integrations &amp; access</h2>
      <p class="muted">Secrets below are shown once. Copy them now — dpanel only keeps them encrypted.</p>

      <div v-if="!settings" class="int-body" aria-busy="true">
        <span class="skeleton skeleton-line" style="width: 60%" />
        <span class="skeleton skeleton-block" style="height: 5rem" />
      </div>
      <div v-else class="int-body">
        <p v-if="error" class="alert alert-error">{{ error }}</p>

        <!-- Network access -->
        <section class="int-section">
          <h3>Network access</h3>
          <label class="checkbox-label">
            <input
              type="checkbox"
              :checked="settings.databaseAccess"
              :disabled="busy || !isAdmin"
              @change="toggle('databaseAccess', ($event.target as HTMLInputElement).checked)"
            />
            Database access — services reach MariaDB as host <code>mariadb</code>
          </label>
          <label class="checkbox-label">
            <input
              type="checkbox"
              :checked="settings.allowInternalApi"
              :disabled="busy || !isAdmin"
              @change="toggle('allowInternalApi', ($event.target as HTMLInputElement).checked)"
            />
            Internal panel API — services reach <code>http://dpanel:3000</code> (needs a site key)
          </label>
          <p v-if="!isAdmin" class="hint">Only an owner or admin can change network access.</p>
        </section>

        <!-- Deploy key -->
        <section class="int-section">
          <h3>Deploy key</h3>
          <p class="hint">
            Read-only SSH key dpanel uses to fetch a <strong>private</strong> repository. No GitHub token is needed.
            <NuxtLink v-if="isAdmin" to="/help/deploy#deploy-key">Help</NuxtLink>
          </p>
          <p v-if="!githubUrl" class="hint">Set a GitHub repository (Deploy → Repository) first.</p>
          <template v-else>
            <DeployKeyBox
              v-if="settings.deployKey"
              :public-key="settings.deployKey.publicKey"
              :fingerprint="settings.deployKey.fingerprint"
              :add-url="deployKeyAddUrl"
            />
            <p v-else class="hint">No key yet — it is made on the next Deploy, or generate it now.</p>
            <div class="int-actions">
              <button type="button" class="btn btn-ghost btn-sm" :disabled="busy" @click="generateDeployKey">
                {{ settings.deployKey ? 'Regenerate key' : 'Generate key' }}
              </button>
            </div>
          </template>
        </section>

        <!-- Webhook -->
        <section class="int-section">
          <h3>GitHub webhook</h3>
          <p class="hint">
            Push to the site branch deploys automatically.
            <NuxtLink v-if="isAdmin" to="/help/deploy#webhook">Help</NuxtLink>
          </p>
          <p v-if="!githubUrl" class="hint">Set a GitHub repository (Deploy → Repository) first.</p>
          <template v-else>
            <p v-if="settings.webhook && !webhookResult" class="hint">
              Webhook is on (<code>/api/hooks/github/{{ settings.webhook.hookId }}</code>). Generating again replaces
              the secret.
            </p>
            <div v-if="webhookResult" class="int-secret">
              <div><span class="label">Payload URL</span><code>{{ origin }}{{ webhookResult.path }}</code></div>
              <div><span class="label">Content type</span><code>application/json</code></div>
              <div><span class="label">Secret</span><code>{{ webhookResult.secret }}</code></div>
              <button type="button" class="btn btn-ghost btn-sm" @click="copy(webhookCopyText)">
                {{ copyFeedback || 'Copy' }}
              </button>
            </div>
            <div class="int-actions">
              <button type="button" class="btn btn-ghost btn-sm" :disabled="busy" @click="generateWebhook">
                {{ settings.webhook ? 'Regenerate secret' : 'Generate webhook' }}
              </button>
              <button
                v-if="settings.webhook"
                type="button"
                class="btn btn-danger btn-sm"
                :disabled="busy"
                @click="disableWebhook"
              >
                Turn off
              </button>
            </div>
          </template>
        </section>

        <!-- Site key -->
        <section v-if="isAdmin" class="int-section">
          <h3>Site API key</h3>
          <p class="hint">
            A key that only works for this site. <strong>Read &amp; Write</strong> lets the app call the panel API
            (env lines below go into an env group); <strong>Deploy</strong> is for CI.
            <NuxtLink v-if="isAdmin" to="/help/deploy#site-keys">Help</NuxtLink>
          </p>
          <div class="int-actions">
            <select v-model="keyPermission" class="select select-sm" aria-label="Permission">
              <option value="read_write">Read &amp; Write (app)</option>
              <option value="read">Read</option>
              <option value="deploy">Deploy (CI)</option>
            </select>
            <button type="button" class="btn btn-ghost btn-sm" :disabled="busy" @click="createKey">Create key</button>
          </div>
          <div v-if="keyResult" class="int-secret">
            <template v-if="keyResult.env">
              <pre class="int-pre">{{ keyResult.env }}</pre>
            </template>
            <template v-else>
              <div><span class="label">Key</span><code>{{ keyResult.key }}</code></div>
              <div><span class="label">Secret</span><code>{{ keyResult.secret }}</code></div>
              <div><span class="label">Deploy URL</span><code>POST {{ origin }}/api/sites/{{ domain }}/deploy</code></div>
            </template>
            <button type="button" class="btn btn-ghost btn-sm" @click="copy(keyCopyText)">
              {{ copyFeedback || 'Copy' }}
            </button>
          </div>
        </section>

        <!-- Registry -->
        <section class="int-section">
          <h3>Private registry</h3>
          <p class="hint">Login used to pull <code>image:</code> services (Image runtime).</p>
          <p v-if="settings.registry" class="hint">
            Saved: <code>{{ settings.registry.username }}@{{ settings.registry.server }}</code>
          </p>
          <div class="int-grid">
            <input v-model="regServer" class="input input-sm" placeholder="ghcr.io" autocomplete="off" />
            <input v-model="regUser" class="input input-sm" placeholder="user name" autocomplete="off" />
            <input v-model="regToken" class="input input-sm" type="password" placeholder="token" autocomplete="off" />
          </div>
          <div class="int-actions">
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              :disabled="busy || !regServer.trim() || !regUser.trim() || !regToken.trim()"
              @click="saveRegistry"
            >
              Save login
            </button>
            <button
              v-if="settings.registry"
              type="button"
              class="btn btn-danger btn-sm"
              :disabled="busy"
              @click="removeRegistry"
            >
              Forget
            </button>
          </div>
        </section>
      </div>

      <div class="modal-actions">
        <button type="button" class="btn btn-primary" :disabled="busy" @click="emit('close')">Close</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
type Settings = {
  allowInternalApi: boolean
  databaseAccess: boolean
  webhook: { hookId: string } | null
  registry: { server: string; username: string } | null
  deployKey: { publicKey: string; fingerprint: string; createdAt: string } | null
}

const props = defineProps<{
  open: boolean
  domain: string
  githubUrl?: string
  settings: Settings | null
}>()
const emit = defineEmits<{ close: []; changed: [] }>()
const { isAdmin } = useAuthMe()

const busy = ref(false)
const error = ref('')
const webhookResult = ref<{ path: string; secret: string } | null>(null)
const keyPermission = ref<'read' | 'read_write' | 'deploy'>('read_write')
const keyResult = ref<{ key: string; secret: string; env: string | null } | null>(null)
const regServer = ref('')
const regUser = ref('')
const regToken = ref('')
const { copyFeedback, copyText } = useCopyText()

const origin = computed(() => (import.meta.client ? window.location.origin : ''))
const base = computed(() => `/api/websites/${encodeURIComponent(props.domain)}`)
const deployKeyAddUrl = computed(() => githubDeployKeyAddUrl(props.githubUrl))
const webhookCopyText = computed(() =>
  webhookResult.value ? `${origin.value}${webhookResult.value.path}\n${webhookResult.value.secret}` : ''
)
const keyCopyText = computed(() => {
  const k = keyResult.value
  if (!k) return ''
  return k.env ?? `DPANEL_API_KEY=${k.key}\nDPANEL_API_SECRET=${k.secret}`
})

function errorText(e: unknown, fallback: string): string {
  const err = e as { data?: { statusMessage?: string }; statusMessage?: string }
  return err.data?.statusMessage || err.statusMessage || fallback
}

function copy(text: string) {
  void copyText(text)
}

async function run(fn: () => Promise<void>, fallback: string) {
  busy.value = true
  error.value = ''
  try {
    await fn()
  } catch (e: unknown) {
    error.value = errorText(e, fallback)
  } finally {
    busy.value = false
  }
}

function toggle(field: 'allowInternalApi' | 'databaseAccess', value: boolean) {
  void run(async () => {
    const res = await $fetch<{ networkError: string | null }>(`${base.value}/settings`, {
      method: 'PUT',
      body: { [field]: value }
    })
    if (res.networkError) error.value = `Saved, but networks were not updated: ${res.networkError}`
    emit('changed')
  }, 'Could not save setting')
}

function generateWebhook() {
  if (props.settings?.webhook && import.meta.client && !confirm('Replace the webhook secret? Update it on GitHub too.')) {
    return
  }
  void run(async () => {
    webhookResult.value = await $fetch<{ path: string; secret: string }>(`${base.value}/webhook`, { method: 'POST' })
    emit('changed')
  }, 'Could not generate webhook')
}

function generateDeployKey() {
  if (
    props.settings?.deployKey &&
    import.meta.client &&
    !confirm('Make a new deploy key? Add the new key on GitHub and delete the old one there — deploys of a private repository fail until you do.')
  ) {
    return
  }
  void run(async () => {
    await $fetch(`${base.value}/deploy-key`, { method: 'POST' })
    emit('changed')
  }, 'Could not generate the deploy key')
}

function disableWebhook() {
  void run(async () => {
    await $fetch(`${base.value}/webhook`, { method: 'DELETE' })
    webhookResult.value = null
    emit('changed')
  }, 'Could not turn off webhook')
}

function createKey() {
  void run(async () => {
    keyResult.value = await $fetch<{ key: string; secret: string; env: string | null }>(`${base.value}/site-key`, {
      method: 'POST',
      body: { permission: keyPermission.value }
    })
  }, 'Could not create key')
}

function saveRegistry() {
  void run(async () => {
    await $fetch(`${base.value}/registry`, {
      method: 'PUT',
      body: { server: regServer.value.trim(), username: regUser.value.trim(), token: regToken.value.trim() }
    })
    regToken.value = ''
    emit('changed')
  }, 'Could not save registry login')
}

function removeRegistry() {
  void run(async () => {
    await $fetch(`${base.value}/registry`, { method: 'DELETE' })
    emit('changed')
  }, 'Could not remove registry login')
}

watch(
  () => props.open,
  (isOpen) => {
    // Secrets live only in this modal while it is open.
    webhookResult.value = null
    keyResult.value = null
    regToken.value = ''
    error.value = ''
    if (isOpen) {
      regServer.value = props.settings?.registry?.server ?? ''
      regUser.value = props.settings?.registry?.username ?? ''
    }
  }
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
.int-modal {
  width: 100%;
  max-width: 640px;
  max-height: 90vh;
  overflow-y: auto;
}
.int-body {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}
.int-section {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding-top: 0.75rem;
  border-top: 1px solid var(--border);
}
.int-section h3 {
  margin: 0;
  font-size: var(--text-md);
}
.int-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  align-items: center;
}
.int-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 0.5rem;
}
.int-secret {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg-subtle);
}
.int-secret code {
  word-break: break-all;
  margin-left: 0.4rem;
}
.int-secret .btn {
  align-self: flex-start;
}
.int-pre {
  margin: 0;
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  white-space: pre-wrap;
  word-break: break-all;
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
.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
  margin-top: 1rem;
}
</style>
