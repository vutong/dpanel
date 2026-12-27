<template>
  <div>
    <h1>Create website</h1>
    <p class="muted">
      Choose the domain and how the project runs. Not sure which runtime?
      <NuxtLink to="/help">Help → Choose a runtime</NuxtLink>
    </p>
    <div v-if="resuming" class="alert alert-info">
      Resuming the first deploy of <strong>{{ createdDomain }}</strong> — log continues below.
    </div>
    <div v-if="message" :class="['alert', ok ? 'alert-success' : 'alert-error']">
      {{ message }}
      <p v-if="!ok && failedHint" class="error-hint">{{ failedHint }}</p>
    </div>
    <div v-if="keyStep" class="card form key-step">
      <h2>Add the deploy key on GitHub</h2>
      <p class="hint">
        <strong>{{ keyStep.domain }}</strong> was created. The repository is private (or GitHub did not answer), so
        dpanel needs read access with this site's deploy key.
      </p>
      <p v-if="keyStep.error" class="alert alert-error">{{ keyStep.error }}</p>
      <DeployKeyBox
        v-if="keyStep.deployKey"
        :public-key="keyStep.deployKey.publicKey"
        :fingerprint="keyStep.deployKey.fingerprint"
        :add-url="keyStep.addUrl"
      />
      <div class="key-actions">
        <button type="button" class="btn btn-primary" :disabled="deploying || !keyStep.deployKey" @click="deployAfterKey">
          <AppIcon name="rocket" :size="16" />
          {{ deploying ? 'Starting…' : 'I added the key — Deploy' }}
        </button>
        <NuxtLink class="btn btn-ghost" :to="`/websites/${encodeURIComponent(keyStep.domain)}`">Open site</NuxtLink>
      </div>
    </div>

    <form v-else class="card form" @submit.prevent="submit">
      <div class="field">
        <label class="label" for="create-domain">Domain</label>
        <input id="create-domain" v-model="domain" class="input" placeholder="app.example.com" required />
      </div>

      <div class="field github-row">
        <label class="checkbox-label">
          <input v-model="useGithub" type="checkbox" />
          Deploy from GitHub
        </label>
      </div>

      <template v-if="useGithub">
        <div class="field">
          <label class="label" for="create-repo">Repository URL</label>
          <input
            id="create-repo"
            v-model="githubUrl"
            class="input"
            placeholder="https://github.com/user/repo"
            required
          />
        </div>
        <div class="field">
          <label class="label" for="create-branch">Branch</label>
          <input id="create-branch" v-model="branch" class="input" placeholder="Empty = repository default branch" />
        </div>
        <p class="hint repo-hint">
          <strong>Public repository:</strong> deploys right after Create.
          <strong>Private repository:</strong> dpanel makes a read-only deploy key for this site — add it on GitHub,
          then click Deploy. No GitHub token is needed.
          <NuxtLink to="/help/deploy#deploy-key">Help</NuxtLink>
        </p>
        <div class="detect-row">
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            :disabled="detecting || !githubUrl.trim()"
            @click="detect"
          >
            <AppIcon name="scan" :size="14" />
            {{ detecting ? 'Checking repository…' : 'Detect runtime' }}
          </button>
          <span v-if="detectText" class="hint detect-text">{{ detectText }}</span>
        </div>
      </template>

      <div class="field">
        <label class="label" for="create-runtime">Runtime</label>
        <select id="create-runtime" v-model="runtime" class="select" required>
          <option disabled value="">Select runtime</option>
          <option v-for="r in runtimeOptions" :key="r.id" :value="r.id">{{ r.selectLabel }}</option>
        </select>
        <p v-if="runtime" class="hint">
          <NuxtLink :to="`/help/runtimes/${runtime}`">What {{ runtimeLabel(runtime) }} needs in the repository</NuxtLink>
          <template v-if="selectedInfo?.usesManifest"> — needs <code>dpanel.yml</code> at the repository root.</template>
        </p>
        <p v-if="selectedInfo?.usesManifest && !useGithub" class="hint">
          Without GitHub, put the code and <code>dpanel.yml</code> in <code>apps/{{ domain || '&lt;domain&gt;' }}/</code>
          (Files), then click Deploy on the site page.
        </p>
      </div>

      <button class="btn btn-primary" type="submit" :disabled="submitting || streamOpen">
        <AppIcon :name="willDeploy ? 'rocket' : 'plus'" :size="16" />
        {{ submitting ? 'Creating…' : willDeploy ? 'Create & deploy' : 'Create' }}
      </button>
    </form>

    <SiteOpStreamModal
      :open="streamOpen"
      :domain="createdDomain"
      op="deploy"
      :resume="streamResume"
      @close="onStreamClose"
      @done="onStreamDone"
    />
  </div>
</template>

<script setup lang="ts">
type DetectAnswer = {
  runtime: string | null
  port: number | null
  reason: 'manifest' | 'dockerfile' | 'nuxt' | 'next' | 'php' | 'static' | 'none'
}

const REASON_TEXT: Record<DetectAnswer['reason'], string> = {
  manifest: 'dpanel.yml found',
  dockerfile: 'Dockerfile found',
  nuxt: 'Nuxt project (package.json)',
  next: 'Next.js — use Docker with your own Dockerfile',
  php: 'PHP files found',
  static: 'index.html found',
  none: 'Could not tell — pick a runtime (see Help)'
}

const domain = ref('')
const runtime = ref('')
type DeployKeyView = { publicKey: string; fingerprint: string; createdAt: string }
type CreateAnswer = {
  op: string | null
  needsDeployKey?: boolean
  deployKey?: DeployKeyView | null
  deployKeyError?: string | null
  deployKeyAddUrl?: string | null
}

const useGithub = ref(false)
const githubUrl = ref('')
const branch = ref('')
const keyStep = ref<{ domain: string; deployKey: DeployKeyView | null; addUrl: string | null; error: string | null } | null>(
  null
)
const deploying = ref(false)
const submitting = ref(false)
const detecting = ref(false)
const detectText = ref('')
const message = ref('')
const ok = ref(false)
const failedHint = ref('')
const createOpSession = useCreateOpSession()
const streamOpen = ref(false)
const streamResume = ref(false)
const resuming = ref(false)
const createdDomain = ref('')

const runtimeOptions = availableRuntimes()
const selectedInfo = computed(() => getRuntimeInfo(runtime.value))
const willDeploy = computed(() => useGithub.value || runtime.value === 'php')

watch(useGithub, (v) => {
  if (!v) detectText.value = ''
})

function errorText(e: unknown, fallback: string): string {
  const err = e as { data?: { statusMessage?: string; message?: string }; statusMessage?: string; message?: string }
  return err.data?.statusMessage || err.data?.message || err.statusMessage || err.message || fallback
}

async function detect() {
  detecting.value = true
  detectText.value = ''
  try {
    const res = await $fetch<DetectAnswer>('/api/websites/detect', {
      method: 'POST',
      body: {
        githubUrl: githubUrl.value.trim(),
        branch: branch.value.trim() || undefined
      }
    })
    const info = getRuntimeInfo(res.runtime)
    if (info?.available) runtime.value = info.id
    const port = res.port ? ` · port ${res.port}` : ''
    detectText.value = info
      ? `Suggested: ${info.label} — ${REASON_TEXT[res.reason]}${port}`
      : REASON_TEXT[res.reason]
  } catch (e: unknown) {
    detectText.value = errorText(e, 'Could not read the repository')
  } finally {
    detecting.value = false
  }
}

function openDeployStream(domainNorm: string, resume: boolean) {
  createdDomain.value = domainNorm
  streamResume.value = resume
  resuming.value = resume
  streamOpen.value = true
  createOpSession.save({ domain: domainNorm, op: 'deploy', runtime: runtime.value })
}

async function resumePendingDeploy() {
  const pending = createOpSession.load()
  if (!pending?.domain) return
  try {
    const s = await $fetch<{ status?: string; op?: string }>(
      `/api/websites/${encodeURIComponent(pending.domain)}/operation`
    )
    if (s.op === 'deploy' && s.status && s.status !== 'none') {
      domain.value = pending.domain
      runtime.value = pending.runtime
      openDeployStream(pending.domain, true)
      if (s.status === 'ok') createOpSession.clear()
      return
    }
  } catch {
    /* site gone — drop the stale session */
  }
  createOpSession.clear()
}

onMounted(() => {
  if (!import.meta.client) return
  void resumePendingDeploy()
})

async function submit() {
  message.value = ''
  failedHint.value = ''
  ok.value = false
  streamResume.value = false
  resuming.value = false
  if (!runtime.value) {
    message.value = 'Please select a runtime'
    return
  }
  const domainNorm = domain.value.trim().toLowerCase()
  const url = useGithub.value ? githubUrl.value.trim() : ''
  if (useGithub.value && !url) {
    message.value = 'Repository URL is required'
    return
  }

  submitting.value = true
  try {
    const res = await $fetch<CreateAnswer>('/api/websites', {
      method: 'POST',
      body: {
        domain: domainNorm,
        runtime: runtime.value,
        githubUrl: url || undefined,
        branch: useGithub.value ? branch.value.trim() || undefined : undefined
      }
    })

    if (res.op === 'deploy') {
      openDeployStream(domainNorm, false)
      return
    }
    if (res.needsDeployKey) {
      keyStep.value = {
        domain: domainNorm,
        deployKey: res.deployKey ?? null,
        addUrl: res.deployKeyAddUrl ?? null,
        error: res.deployKeyError ?? null
      }
      return
    }
    ok.value = true
    await navigateTo(`/websites/${encodeURIComponent(domainNorm)}`)
  } catch (e: unknown) {
    message.value = errorText(e, 'Failed to create website')
  } finally {
    submitting.value = false
  }
}

async function deployAfterKey() {
  const step = keyStep.value
  if (!step) return
  deploying.value = true
  message.value = ''
  try {
    await $fetch(`/api/websites/${encodeURIComponent(step.domain)}/deploy`, { method: 'POST', body: {} })
    keyStep.value = null
    openDeployStream(step.domain, false)
  } catch (e: unknown) {
    message.value = errorText(e, 'Could not start the deploy')
    ok.value = false
  } finally {
    deploying.value = false
  }
}

function onStreamClose(payload?: { terminal?: boolean }) {
  streamOpen.value = false
  streamResume.value = false
  resuming.value = false
  if (payload?.terminal) createOpSession.clear()
  void navigateTo(`/websites/${encodeURIComponent(createdDomain.value)}`)
}

function onStreamDone(payload: { ok: boolean; message: string }) {
  ok.value = payload.ok
  message.value = payload.message
  createOpSession.clear()
  failedHint.value = payload.ok
    ? ''
    : 'The website exists. Open it, fix the problem shown in the log (see Help → Troubleshooting), then click Deploy again.'
}
</script>

<style scoped>
.muted { color: var(--muted); margin: 0.5rem 0 1rem; }
.form { max-width: 560px; margin-top: 1rem; }
.github-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 1rem 1.25rem;
}
.checkbox-label { display: flex; align-items: center; gap: 0.5rem; font-weight: 500; cursor: pointer; }
.checkbox-label input { width: auto; }
.detect-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
  margin-bottom: 1rem;
}
.detect-text { margin: 0; }
.repo-hint { margin: -0.25rem 0 0.75rem; }
.key-step { display: flex; flex-direction: column; gap: 0.75rem; }
.key-step h2 { margin: 0; }
.key-step .hint { margin: 0; }
.key-actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
.hint {
  margin: 0.5rem 0 0;
  font-size: var(--text-xs);
  color: var(--muted);
  line-height: 1.45;
}
.error-hint {
  margin: 0.5rem 0 0;
  font-size: var(--text-xs);
  line-height: 1.45;
}
</style>
