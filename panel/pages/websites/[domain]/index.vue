<template>
  <div class="site-manager">
    <nav class="breadcrumb">
      <NuxtLink to="/websites" class="crumb-link">
        <AppIcon name="arrow-left" :size="16" />
        Websites
      </NuxtLink>
    </nav>

    <div v-if="siteLoading" class="site-skel" aria-busy="true">
      <header class="site-header card" aria-hidden="true">
        <div class="site-header-main">
          <span class="skeleton skeleton-text-lg" style="width: 14rem; height: 1.5rem" />
          <span class="skeleton skeleton-text" style="width: 3.5rem" />
          <span class="skeleton skeleton-text" style="width: 3.25rem" />
        </div>
        <div class="skel-meta">
          <span class="skeleton skeleton-line" style="width: 40%" />
          <span class="skeleton skeleton-line" style="width: 55%" />
        </div>
      </header>
      <div class="card section" aria-hidden="true">
        <span class="skeleton skeleton-line" style="width: 30%; margin-bottom: 1rem" />
        <span class="skeleton skeleton-block" style="height: 4.5rem" />
      </div>
    </div>
    <div v-else-if="loadError" class="alert alert-error">{{ loadError }}</div>
    <template v-else-if="site">
      <header class="site-header card">
        <div class="site-header-main">
          <h1>{{ site.domain }}</h1>
          <NuxtLink
            v-if="runtimeInfo && isAdmin"
            :to="`/help/runtimes/${runtimeInfo.id}`"
            :class="runtimeBadgeClass(site.runtime)"
            title="How this runtime works"
          >
            {{ runtimeInfo.label }}
          </NuxtLink>
          <span v-else-if="runtimeInfo" :class="runtimeBadgeClass(site.runtime)">{{ runtimeInfo.label }}</span>
          <span v-else class="badge">{{ site.runtime || '—' }}</span>
          <span v-if="site.pendingDeleteAt" class="badge badge-pending">
            Pending delete — expires {{ formatDate(site.pendingDeleteExpiresAt || undefined) }}
          </span>
          <span v-else-if="site.suspendedAt" class="status-inactive">Inactive</span>
          <span v-else class="status-active">Active</span>
        </div>
        <dl class="meta-grid">
          <div>
            <dt>Created</dt>
            <dd>{{ formatDate(site.createdAt) }}</dd>
          </div>
          <div v-if="resources">
            <dt>Site limits</dt>
            <dd>{{ limitsSummary }}</dd>
          </div>
          <div v-if="site.githubUrl">
            <dt>GitHub</dt>
            <dd>
              <a
                :href="site.githubUrl"
                class="meta-ellipsis"
                target="_blank"
                rel="noopener noreferrer"
                :title="site.githubUrl"
              >{{ site.githubUrl }}</a>
            </dd>
          </div>
          <div v-if="site.githubUrl">
            <dt>Branch</dt>
            <dd>{{ site.branch || 'default' }}</dd>
          </div>
        </dl>
      </header>

      <div v-if="site.runtimeProblem" class="alert alert-error">{{ site.runtimeProblem }}</div>
      <div v-if="site.suspendedAt && !site.pendingDeleteAt && !msg" class="alert alert-error">
        This website is suspended (inactive). It is offline and not using CPU or RAM. Unsuspend to bring it back online.
      </div>

      <PageAlert :message="msg" :success="ok" :alert-key="alertKey" @dismiss="clearAlert" />

      <section v-if="active && !site.runtimeProblem && (can(domainParam, 'deploy') || can(domainParam, 'config'))" class="section">
        <h2 class="section-title">Deploy</h2>
        <div class="tile-grid">
          <button v-if="can(domainParam, 'deploy')" type="button" class="tile" :disabled="busy" @click="openDeploy">
            <AppIcon name="git-pull" :size="22" />
            <span class="tile-title">Deploy</span>
            <span class="tile-desc">{{ site.githubUrl ? 'Build the latest commit and switch' : 'Build apps/' + site.domain + ' and switch' }}</span>
          </button>
          <button v-if="can(domainParam, 'deploy')" type="button" class="tile" :disabled="busy || !hasActiveRelease" @click="applyNow">
            <AppIcon name="wrench" :size="22" />
            <span class="tile-title">Apply env &amp; limits</span>
            <span class="tile-desc">Re-create the running release, no rebuild</span>
          </button>
          <button
            v-if="site.runtime === 'php' && can(domainParam, 'deploy')"
            type="button"
            class="tile"
            :disabled="busy"
            @click="startFixPermissions"
          >
            <AppIcon name="lock" :size="22" />
            <span class="tile-title">Fix permissions</span>
            <span class="tile-desc">Repair owner/mode after FTP or manual upload</span>
          </button>
          <button v-if="isAdmin" type="button" class="tile" :disabled="busy" @click="openSwitch">
            <AppIcon name="cpu" :size="22" />
            <span class="tile-title">Change runtime</span>
            <span class="tile-desc">{{ site.githubUrl ? 'Remove this runtime, deploy fresh from GitHub' : 'Needs a GitHub repository' }}</span>
          </button>
        </div>
      </section>

      <SiteRuntimePanel
        v-if="!site.pendingDeleteAt && !site.runtimeProblem"
        ref="runtimePanel"
        :domain="domainParam"
        :disabled="busy || !active || !can(domainParam, 'deploy')"
        @started="onRuntimeOpStarted"
        @error="(m: string) => showAlert(m, false)"
        @loaded="onRuntimeLoaded"
      />

      <section v-if="site.pendingDeleteAt && can(domainParam, 'delete')" class="section">
        <h2 class="section-title">Pending deletion</h2>
        <p class="section-intro">
          This site is offline. Restore within 24 hours or it will be permanently deleted
          (including apps, containers, releases and linked MariaDB databases).
        </p>
        <div class="tile-grid">
          <button type="button" class="tile" :disabled="busy" @click="restoreSite">
            <AppIcon name="git-pull" :size="22" />
            <span class="tile-title">Restore</span>
            <span class="tile-desc">Bring site back online</span>
          </button>
          <button type="button" class="tile tile--danger" :disabled="busy" @click="openPurge">
            <AppIcon name="trash" :size="22" />
            <span class="tile-title">Delete forever</span>
            <span class="tile-desc">Purge now — cannot undo</span>
          </button>
        </div>
      </section>

      <section v-if="active && !site.runtimeProblem && (can(domainParam, 'config') || isAdmin)" class="section">
        <h2 class="section-title">Configuration</h2>
        <div class="tile-grid">
          <button v-if="can(domainParam, 'config')" type="button" class="tile" :disabled="busy" @click="envOpen = true">
            <AppIcon name="edit" :size="22" />
            <span class="tile-title">Env groups</span>
            <span class="tile-desc">Environment variables (encrypted)</span>
          </button>
          <button v-if="can(domainParam, 'config')" type="button" class="tile" :disabled="busy" @click="integrationsOpen = true">
            <AppIcon name="shield" :size="22" />
            <span class="tile-title">Integrations</span>
            <span class="tile-desc">Webhook, site key, registry, database access</span>
          </button>
          <button v-if="can(domainParam, 'config')" type="button" class="tile" :disabled="busy" @click="routingOpen = true">
            <AppIcon name="globe" :size="22" />
            <span class="tile-title">Public domains</span>
            <span class="tile-desc">Wildcard &amp; extra domains</span>
          </button>
          <button
            v-if="runtimeInfo?.hasContainers && isAdmin"
            type="button"
            class="tile"
            :disabled="busy"
            @click="resourcesOpen = true"
          >
            <AppIcon name="cpu" :size="22" />
            <span class="tile-title">Resources</span>
            <span class="tile-desc">CPU and RAM ceiling for the site</span>
          </button>
        </div>
      </section>

      <section v-if="site.runtime === 'php' && active" class="section">
        <h2 class="section-title">PHP setup</h2>
        <ol class="php-setup">
          <li>
            Web root is <code>public/</code> when the repository has one (Laravel), otherwise the repository root
            (WordPress, plain PHP) — chosen at each Deploy. Both work:
            <pre class="php-tree" aria-label="Example directory trees">├── index.php          ├── composer.json
└── wp-content/        └── public/
                           └── index.php</pre>
          </li>
          <li>
            Turn on <strong>Integrations → Database access</strong>, then set <code>DB_HOST</code> to
            <code>mariadb</code> (not <code>localhost</code>).
          </li>
        </ol>
      </section>

      <section class="section">
        <h2 class="section-title">Others</h2>
        <div class="tile-grid">
          <NuxtLink v-if="can(domainParam, 'files')" :to="`/websites/${encodeURIComponent(site.domain)}/files`" class="tile">
            <AppIcon name="folder" :size="22" />
            <span class="tile-title">File manager</span>
            <span class="tile-desc">Browse apps/{{ site.domain }}/</span>
          </NuxtLink>
          <button type="button" class="tile" @click="logOpen = true">
            <AppIcon name="eye" :size="22" />
            <span class="tile-title">Logs</span>
            <span class="tile-desc">Deploy, rollback{{ runtimeInfo?.hasContainers ? ' & container output' : '' }}</span>
          </button>
          <button
            v-if="active && can(domainParam, 'files')"
            type="button"
            class="tile"
            :class="{ 'tile--locked': scanLocked }"
            :disabled="busy"
            @click="openClamScan"
          >
            <AppIcon name="scan" :size="22" />
            <span class="tile-title">Scan Virus</span>
            <span class="tile-desc">ClamAV malware scan for this site</span>
            <span v-if="scanLocked" class="scan-badge scan-badge--running">Scanning…</span>
          </button>
          <button v-if="active && can(domainParam, 'deploy')" type="button" class="tile" :disabled="busy" @click="openSuspend">
            <AppIcon name="pause" :size="22" />
            <span class="tile-title">Suspend</span>
            <span class="tile-desc">Take offline — no CPU or RAM</span>
          </button>
          <button
            v-if="site.suspendedAt && !site.pendingDeleteAt && can(domainParam, 'deploy')"
            type="button"
            class="tile"
            :disabled="busy"
            @click="openUnsuspend"
          >
            <AppIcon name="power" :size="22" />
            <span class="tile-title">Unsuspend</span>
            <span class="tile-desc">Bring site back online</span>
          </button>
        </div>
      </section>

      <section v-if="!site.pendingDeleteAt && can(domainParam, 'delete')" class="section section--danger">
        <button type="button" class="btn-delete-quiet" :disabled="busy" @click="openDelete">
          Delete website…
        </button>
      </section>
    </template>

    <SiteClamScanModal
      :open="clamScanOpen"
      :domain="domainParam"
      @close="clamScanOpen = false"
      @started="onClamScanStarted"
    />

    <SiteOpStreamModal
      :open="!!streamOp"
      :domain="domainParam"
      :op="streamOp ?? 'deploy'"
      :resume="streamResume"
      @close="onStreamClose"
      @done="onStreamDone"
    />
    <SiteEnvGroupsModal :open="envOpen" :domain="domainParam" @close="envOpen = false" @saved="onEnvSaved" />
    <SiteIntegrationsModal
      :open="integrationsOpen"
      :domain="domainParam"
      :github-url="site?.githubUrl"
      :settings="runtimeView?.settings ?? null"
      @close="integrationsOpen = false"
      @changed="reloadRuntime"
    />
    <SiteLogViewModal
      :open="logOpen"
      :domain="domainParam"
      :has-containers="runtimeInfo?.hasContainers !== false"
      :show-fix-permissions="site?.runtime === 'php'"
      @close="logOpen = false"
    />
    <SiteRoutingModal
      :open="routingOpen"
      :domain="domainParam"
      @close="routingOpen = false"
      @saved="onRoutingSaved"
    />
    <SiteResourcesModal
      :open="resourcesOpen"
      :domain="domainParam"
      @close="resourcesOpen = false"
      @saved="onResourcesSaved"
    />

    <div v-if="deployOpen" class="modal-backdrop" @click.self="deployOpen = false">
      <div class="modal card" role="dialog" aria-labelledby="deploy-title">
        <h2 id="deploy-title">Deploy</h2>
        <p class="muted">
          Build a new release of <strong>{{ site?.domain }}</strong>, check health, then switch traffic.
          The running release stays up until the new one is healthy.
          <NuxtLink v-if="isAdmin" to="/help/deploy">Help</NuxtLink>
        </p>
        <div class="field">
          <label class="label" for="deploy-repo">Repository URL</label>
          <input
            id="deploy-repo"
            v-model="deployGithubUrl"
            class="input"
            type="url"
            placeholder="Empty = deploy the files in apps/<domain>/"
            autocomplete="off"
          />
        </div>
        <template v-if="deployGithubUrl.trim()">
          <div class="field">
            <label class="label" for="deploy-branch">Branch</label>
            <input id="deploy-branch" v-model="deployBranch" class="input" placeholder="Empty = default branch" />
          </div>
          <div class="field">
            <label class="label" for="deploy-ref">Commit or tag (optional)</label>
            <input id="deploy-ref" v-model="deployRef" class="input" placeholder="Empty = latest commit of the branch" />
          </div>
          <p class="muted">
            Private repository: add this site's deploy key on GitHub first —
            <a href="#" @click.prevent="openIntegrationsFromDeploy">Integrations → Deploy key</a>.
          </p>
        </template>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" @click="deployOpen = false">Cancel</button>
          <button type="button" class="btn btn-primary" :disabled="busy" @click="confirmDeploy">Deploy</button>
        </div>
      </div>
    </div>

    <div v-if="switchOpen" class="modal-backdrop" @click.self="!busy && (switchOpen = false)">
      <div class="modal card" role="dialog" aria-labelledby="switch-title">
        <h2 id="switch-title">Change runtime</h2>
        <template v-if="!site?.githubUrl">
          <p class="muted">
            Changing runtime downloads the code again from GitHub. Set a repository first:
            <a href="#" @click.prevent="openDeployFromSwitch">Deploy → Repository URL</a>.
          </p>
          <div class="modal-actions">
            <button type="button" class="btn btn-ghost" @click="switchOpen = false">Close</button>
          </div>
        </template>
        <template v-else>
          <p class="muted">
            Current runtime of <strong>{{ site?.domain }}</strong>: <strong>{{ runtimeInfo?.label || site?.runtime }}</strong>.
            <NuxtLink v-if="isAdmin" to="/help">Choose a runtime</NuxtLink>
          </p>
          <div class="field">
            <label class="label" for="switch-runtime">New runtime</label>
            <select id="switch-runtime" v-model="switchRuntime" class="select">
              <option value="" disabled>Choose…</option>
              <option v-for="r in switchOptions" :key="r.id" :value="r.id">{{ r.selectLabel }}</option>
            </select>
            <p v-if="switchRequirement" class="muted switch-hint">{{ switchRequirement }}</p>
          </div>
          <div v-if="switchRuntime === 'image'" class="field">
            <label class="label" for="switch-tag">Image tag</label>
            <input id="switch-tag" v-model="switchTag" class="input" placeholder="e.g. 1.4.2 or a commit sha" autocomplete="off" />
          </div>
          <div class="alert alert-warn switch-warn">
            <strong>This cannot be undone.</strong>
            <ul class="delete-list">
              <li>
                The code in <code>apps/{{ site?.domain }}/</code> on the server is <strong>deleted</strong> and
                downloaded again from GitHub ({{ site?.branch || 'default branch' }}). Files that are not in git are lost:
                <code>.env</code>, uploads (<code>wp-content/uploads</code>, <code>storage/app/public</code>), files
                changed with the File manager or FTP.
              </li>
              <li>All containers, images and releases of the current runtime are removed — no Rollback to it.</li>
              <li>The site is offline while the new runtime builds. If the build or health check fails, it stays offline until a Deploy succeeds.</li>
            </ul>
          </div>
          <p class="muted">
            Checked first, with nothing removed if it fails: the repository can be fetched and has the files the
            new runtime needs. Kept: databases, env groups, deploy key, webhook, site API keys, public domains,
            resources and declared volumes.
          </p>
          <div class="field">
            <label class="label" for="switch-confirm">
              Type <code>{{ site?.domain }}</code> to confirm
            </label>
            <input
              id="switch-confirm"
              v-model="switchConfirm"
              class="input"
              type="text"
              autocomplete="off"
              spellcheck="false"
              :placeholder="site?.domain"
            />
          </div>
          <div class="modal-actions">
            <button type="button" class="btn btn-ghost" :disabled="busy" @click="switchOpen = false">Cancel</button>
            <button type="button" class="btn btn-danger" :disabled="!switchReady || busy" @click="confirmSwitch">
              Delete code &amp; change runtime
            </button>
          </div>
        </template>
      </div>
    </div>

    <div v-if="suspendOpen" class="modal-backdrop" @click.self="!busy && (suspendOpen = false)">
      <div class="modal card" role="dialog" aria-labelledby="suspend-title">
        <h2 id="suspend-title">Suspend website</h2>
        <p class="muted">
          <strong>{{ site?.domain }}</strong> will go offline completely: nginx stops serving traffic
          <template v-if="runtimeInfo?.hasContainers"> and its containers are stopped</template>.
          It will not use CPU or RAM until you Unsuspend.
        </p>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" :disabled="busy" @click="suspendOpen = false">Cancel</button>
          <button type="button" class="btn btn-primary" :disabled="busy" @click="confirmSuspend">
            {{ busy ? 'Suspending…' : 'Suspend' }}
          </button>
        </div>
      </div>
    </div>

    <div v-if="unsuspendOpen" class="modal-backdrop" @click.self="!busy && (unsuspendOpen = false)">
      <div class="modal card" role="dialog" aria-labelledby="unsuspend-title">
        <h2 id="unsuspend-title">Unsuspend website</h2>
        <p class="muted">
          Bring <strong>{{ site?.domain }}</strong> back online: restore nginx
          <template v-if="runtimeInfo?.hasContainers"> and start the active release</template>.
          This may take a moment.
        </p>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" :disabled="busy" @click="unsuspendOpen = false">Cancel</button>
          <button type="button" class="btn btn-primary" :disabled="busy" @click="confirmUnsuspend">
            {{ busy ? 'Unsuspending…' : 'Unsuspend' }}
          </button>
        </div>
      </div>
    </div>

    <div v-if="deleteOpen" class="modal-backdrop" @click.self="closeDelete">
      <div class="modal card" role="dialog" aria-labelledby="delete-title">
        <h2 id="delete-title">{{ deleteForever ? 'Delete forever' : 'Delete website' }}</h2>
        <template v-if="deletePhase === 'confirm'">
          <template v-if="deleteForever">
            <p class="muted">
              Permanently remove <strong>{{ site?.domain }}</strong> now. This cannot be undone.
            </p>
            <ul class="delete-list">
              <li>Panel registry, nginx, <code>apps/{{ site?.domain }}/</code></li>
              <li v-if="runtimeInfo?.hasContainers">Containers, images, networks and volumes of every release</li>
              <li>Env groups, webhook, site API keys</li>
              <li>Linked MariaDB databases &amp; users</li>
              <li>Routing, resource limits, site logs</li>
            </ul>
          </template>
          <template v-else>
            <p class="muted">
              <strong>{{ site?.domain }}</strong> will go offline and wait <strong>24 hours</strong> before
              permanent deletion. You can Restore anytime within that window.
            </p>
            <ul class="delete-list">
              <li>Public access stops (nginx + containers offline)</li>
              <li>Apps, releases, env groups, routing, and linked MariaDB are kept until purge</li>
              <li>After 24 hours (or Delete forever), everything is removed</li>
            </ul>
          </template>
          <div class="field">
            <label class="label" :for="deleteInputId">
              Type <code>{{ site?.domain }}</code> to confirm
            </label>
            <input
              :id="deleteInputId"
              v-model="deleteConfirm"
              class="input"
              type="text"
              autocomplete="off"
              spellcheck="false"
              :placeholder="site?.domain"
              @keydown.enter="deleteConfirmMatches && confirmDelete()"
            />
          </div>
        </template>
        <p v-else class="alert alert-info">
          {{ deleteForever ? 'Permanent deletion is running…' : 'Site marked for deletion…' }}
        </p>
        <div class="modal-actions">
          <button v-if="deletePhase === 'confirm'" type="button" class="btn btn-ghost" @click="closeDelete">
            Cancel
          </button>
          <button
            v-if="deletePhase === 'confirm'"
            type="button"
            class="btn btn-danger"
            :disabled="!deleteConfirmMatches"
            @click="confirmDelete"
          >
            {{ deleteForever ? 'Delete forever' : 'Schedule delete (24h)' }}
          </button>
          <button v-else type="button" class="btn btn-primary" @click="closeDelete">Close</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { SiteOpKind } from '~/components/SiteOpStreamModal.vue'
import type { RuntimeViewData } from '~/components/SiteRuntimePanel.vue'

type Site = {
  domain: string
  runtime: string
  githubUrl?: string
  branch?: string
  createdAt?: string
  pendingDeleteAt?: string | null
  pendingDeleteExpiresAt?: string | null
  suspendedAt?: string | null
  runtimeProblem?: string | null
}
type Resources = { cpuLimit: number; memoryMb: number; diskGb: number; appDirBytes?: number | null }
type RuntimePanelRef = { reload: () => Promise<void> }

const route = useRoute()
const domainParam = computed(() => decodeURIComponent(String(route.params.domain || '')))
const { isAdmin, can } = useAuthMe()

const { data, pending, error, refresh } = await useFetch<{
  site: Site
  resources: Resources | null
}>(() => `/api/websites/${encodeURIComponent(domainParam.value)}`, {
  watch: [domainParam]
})

const site = computed(() => data.value?.site)
const resources = computed(() => data.value?.resources)
const runtimeInfo = computed(() => getRuntimeInfo(site.value?.runtime))
const active = computed(() => !!site.value && !site.value.pendingDeleteAt && !site.value.suspendedAt)
const siteLoading = computed(() => pending.value && !error.value)
const loadError = computed(() => {
  if (!error.value) return ''
  const e = error.value as { data?: { statusMessage?: string }; statusMessage?: string }
  return e.data?.statusMessage || e.statusMessage || 'Site not found'
})

const limitsSummary = computed(() => {
  const r = resources.value
  if (!r) return '—'
  const parts: string[] = []
  if (r.cpuLimit > 0) parts.push(`${r.cpuLimit} CPU`)
  if (r.memoryMb > 0) parts.push(`${r.memoryMb} MB RAM`)
  return parts.length ? parts.join(' · ') : 'Not set (unlimited)'
})

const runtimePanel = ref<RuntimePanelRef | null>(null)
const runtimeView = ref<RuntimeViewData | null>(null)
const hasActiveRelease = computed(() => !!runtimeView.value?.activeRelease)

const clamScanOpen = ref(false)
const { msg, ok, alertKey, clearAlert, showAlert } = usePageAlert()
const { activeScan, polling: scanPolling, startPoll: startClamPoll, resumePollIfRunning: resumeClamPoll } =
  useClamavScan({ domain: () => domainParam.value })
const scanLocked = computed(() => scanPolling.value || activeScan.value?.status === 'running')

const busy = ref(false)
const streamOp = ref<SiteOpKind | null>(null)
const streamResume = ref(false)
const envOpen = ref(false)
const integrationsOpen = ref(false)
const logOpen = ref(false)
const routingOpen = ref(false)
const resourcesOpen = ref(false)
const deployOpen = ref(false)
const deployGithubUrl = ref('')
const deployBranch = ref('')
const deployRef = ref('')
const switchOpen = ref(false)
const switchRuntime = ref('')
const switchTag = ref('')
const switchConfirm = ref('')
const switchOptions = computed(() => availableRuntimes().filter((r) => r.id !== site.value?.runtime))
const SWITCH_NEEDS: Record<string, string> = {
  node: 'Needs package.json in the repository (built with the Node preset).',
  php: 'Needs index.php or composer.json in the repository (nginx serves public/ if present, else the repository root).',
  docker: 'Needs dpanel.yml with runtime: docker in the repository.',
  compose: 'Needs dpanel.yml with runtime: compose in the repository.',
  image: 'Needs dpanel.yml with runtime: image in the repository, and an image tag.',
  static: 'Needs dpanel.yml with runtime: static in the repository.'
}
const switchRequirement = computed(() => SWITCH_NEEDS[switchRuntime.value] || '')
const switchReady = computed(() => {
  const expected = site.value?.domain?.trim().toLowerCase() || ''
  return (
    !!switchRuntime.value &&
    (switchRuntime.value !== 'image' || !!switchTag.value.trim()) &&
    expected.length > 0 &&
    switchConfirm.value.trim().toLowerCase() === expected
  )
})
const deleteOpen = ref(false)
const suspendOpen = ref(false)
const unsuspendOpen = ref(false)
const deletePhase = ref<'confirm' | 'background'>('confirm')
const deleteConfirm = ref('')
const deleteForever = ref(false)
const deleteInputId = `delete-confirm-${Math.random().toString(36).slice(2, 9)}`

const deleteConfirmMatches = computed(() => {
  const expected = site.value?.domain?.trim().toLowerCase() || ''
  return expected.length > 0 && deleteConfirm.value.trim().toLowerCase() === expected
})

function errorText(e: unknown, fallback: string): string {
  const err = e as { data?: { statusMessage?: string }; statusMessage?: string }
  return err.data?.statusMessage || err.statusMessage || fallback
}

function formatDate(iso?: string) {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-US')
}

function openClamScan() {
  clearAlert()
  clamScanOpen.value = true
}

function onClamScanStarted(scanId: string) {
  clearAlert()
  startClamPoll(scanId)
}

function onRuntimeLoaded(view: RuntimeViewData) {
  runtimeView.value = view
}

async function reloadRuntime() {
  await runtimePanel.value?.reload()
}

function startStream(op: SiteOpKind) {
  busy.value = true
  streamResume.value = false
  streamOp.value = op
}

function openDeploy() {
  deployGithubUrl.value = site.value?.githubUrl || ''
  deployBranch.value = site.value?.branch || ''
  deployRef.value = ''
  deployOpen.value = true
  clearAlert()
}

function openIntegrationsFromDeploy() {
  deployOpen.value = false
  integrationsOpen.value = true
}

async function confirmDeploy() {
  if (!site.value) return
  clearAlert()
  const url = deployGithubUrl.value.trim()
  const ref = deployRef.value.trim()
  try {
    const res = await $fetch<{ queued: boolean }>(`/api/websites/${encodeURIComponent(site.value.domain)}/deploy`, {
      method: 'POST',
      body: {
        githubUrl: url || undefined,
        branch: url ? deployBranch.value.trim() : undefined,
        ref: ref || undefined
      }
    })
    deployOpen.value = false
    await refresh()
    if (res.queued) {
      showAlert('Another operation is running — this deploy is queued and starts right after it.', true)
      await reloadRuntime()
      return
    }
    startStream('deploy')
  } catch (e: unknown) {
    showAlert(errorText(e, 'Could not start deploy'), false)
  }
}

function openSwitch() {
  switchRuntime.value = ''
  switchTag.value = ''
  switchConfirm.value = ''
  switchOpen.value = true
  clearAlert()
}

function openDeployFromSwitch() {
  switchOpen.value = false
  openDeploy()
}

async function confirmSwitch() {
  if (!site.value || !switchReady.value) return
  clearAlert()
  try {
    await $fetch(`/api/websites/${encodeURIComponent(site.value.domain)}/runtime-switch`, {
      method: 'POST',
      body: {
        runtime: switchRuntime.value,
        tag: switchRuntime.value === 'image' ? switchTag.value.trim() : undefined,
        confirm: switchConfirm.value.trim()
      }
    })
    switchOpen.value = false
    startStream('deploy')
  } catch (e: unknown) {
    showAlert(errorText(e, 'Could not change runtime'), false)
  }
}

async function applyNow() {
  if (!site.value) return
  clearAlert()
  try {
    await $fetch(`/api/websites/${encodeURIComponent(site.value.domain)}/apply`, { method: 'POST' })
    startStream('rollback')
  } catch (e: unknown) {
    showAlert(errorText(e, 'Could not apply'), false)
  }
}

function onRuntimeOpStarted(payload: { op: 'rollback' }) {
  clearAlert()
  startStream(payload.op)
}

async function startFixPermissions() {
  if (!site.value || site.value.runtime !== 'php') return
  clearAlert()
  try {
    await $fetch(`/api/websites/${encodeURIComponent(site.value.domain)}/fix-permissions`, { method: 'POST' })
    startStream('fix-permissions')
  } catch (e: unknown) {
    showAlert(errorText(e, 'Could not start fix permissions'), false)
  }
}

function onStreamClose() {
  busy.value = false
  streamOp.value = null
  streamResume.value = false
  void refresh() // runtime may have changed (Change runtime)
  void reloadRuntime()
}

function onStreamDone(payload: { ok: boolean; message: string }) {
  busy.value = false
  if (payload.ok) streamOp.value = null
  showAlert(payload.message, payload.ok)
  void refresh()
  void reloadRuntime()
}

// Resume the console after F5 if a site op is still running or failed.
onMounted(() => {
  if (!import.meta.client || !domainParam.value) return
  if (can(domainParam.value, 'files')) void resumeClamPoll()
  void $fetch<{ status?: string; op?: string }>(`/api/websites/${encodeURIComponent(domainParam.value)}/operation`)
    .then((s) => {
      const op = s.op
      if (op !== 'deploy' && op !== 'rollback' && op !== 'fix-permissions') return
      if (s.status !== 'running' && s.status !== 'error') return
      busy.value = true
      streamResume.value = true
      streamOp.value = op
    })
    .catch(() => {})
})

function onEnvSaved(payload: { group: string; applied: boolean }) {
  if (payload.applied) {
    envOpen.value = false
    startStream('rollback')
    return
  }
  showAlert(`Env group "${payload.group}" saved — applies at the next deploy (or Apply env & limits)`, true)
}

function onRoutingSaved() {
  routingOpen.value = false
  showAlert('Public domains saved (nginx reloaded)', true)
}

async function onResourcesSaved() {
  resourcesOpen.value = false
  await refresh()
  await reloadRuntime()
  showAlert('Resource limits saved and applied to the running containers', true)
}

function openDelete() {
  deleteForever.value = false
  deleteOpen.value = true
  deletePhase.value = 'confirm'
  deleteConfirm.value = ''
  clearAlert()
}

function openPurge() {
  deleteForever.value = true
  deleteOpen.value = true
  deletePhase.value = 'confirm'
  deleteConfirm.value = ''
  clearAlert()
}

function closeDelete() {
  deleteOpen.value = false
  deletePhase.value = 'confirm'
  deleteConfirm.value = ''
  deleteForever.value = false
}

async function restoreSite() {
  if (!site.value || busy.value) return
  busy.value = true
  clearAlert()
  try {
    await $fetch(`/api/websites/${encodeURIComponent(site.value.domain)}/restore`, { method: 'POST' })
    showAlert(`Restored ${site.value.domain}`, true)
    await refresh()
  } catch (e: unknown) {
    showAlert(errorText(e, 'Restore failed'), false)
  } finally {
    busy.value = false
  }
}

function openSuspend() {
  clearAlert()
  suspendOpen.value = true
}

async function confirmSuspend() {
  if (!site.value || busy.value) return
  busy.value = true
  clearAlert()
  try {
    await $fetch(`/api/websites/${encodeURIComponent(site.value.domain)}/suspend`, { method: 'POST' })
    suspendOpen.value = false
    await refresh()
  } catch (e: unknown) {
    showAlert(errorText(e, 'Suspend failed'), false)
  } finally {
    busy.value = false
  }
}

function openUnsuspend() {
  clearAlert()
  unsuspendOpen.value = true
}

async function confirmUnsuspend() {
  if (!site.value || busy.value) return
  busy.value = true
  clearAlert()
  try {
    await $fetch(`/api/websites/${encodeURIComponent(site.value.domain)}/unsuspend`, { method: 'POST' })
    unsuspendOpen.value = false
    showAlert(`Unsuspended ${site.value.domain}`, true)
    await refresh()
  } catch (e: unknown) {
    showAlert(errorText(e, 'Unsuspend failed'), false)
  } finally {
    busy.value = false
  }
}

function confirmDelete() {
  if (!site.value || deletePhase.value !== 'confirm' || !deleteConfirmMatches.value) return
  const domain = site.value.domain
  const forever = deleteForever.value
  deletePhase.value = 'background'
  const url = forever
    ? `/api/websites/${encodeURIComponent(domain)}?forever=1`
    : `/api/websites/${encodeURIComponent(domain)}`
  void $fetch(url, { method: 'DELETE' })
    .then(async () => {
      if (forever) {
        showAlert(`Purging ${domain}…`, true)
        setTimeout(() => navigateTo('/websites'), 2500)
      } else {
        showAlert(`${domain} scheduled for deletion (24h). You can Restore anytime.`, true)
        closeDelete()
        await refresh()
      }
    })
    .catch((e: unknown) => {
      showAlert(errorText(e, 'Delete failed'), false)
      deletePhase.value = 'confirm'
    })
}
</script>

<style scoped>
.breadcrumb {
  margin-bottom: 1rem;
}
.site-skel .section {
  margin-top: 1rem;
}
.skel-meta {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin-top: 0.25rem;
}
.crumb-link {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  font-size: var(--text-sm);
  color: var(--muted);
  text-decoration: none;
}
.crumb-link:hover {
  color: var(--accent);
}
.site-header {
  padding: 1.25rem 1.35rem;
  margin-bottom: 1.25rem;
}
.site-header-main {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
  margin-bottom: 1rem;
}
.site-header h1 {
  word-break: break-word;
}
.meta-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem 2rem;
  font-size: var(--text-sm);
}
.meta-grid > div {
  min-width: 0;
  max-width: min(100%, 22rem);
}
.meta-grid dt {
  font-size: var(--text-xs);
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--muted);
  margin-bottom: 0.15rem;
}
.meta-ellipsis {
  display: block;
  color: inherit;
  text-decoration: none;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.meta-ellipsis:hover {
  color: var(--accent);
  text-decoration: underline;
}
.section {
  margin-bottom: 2rem;
}
.section-title {
  font-size: var(--text-base);
  margin-bottom: 0.75rem;
  color: var(--text);
}
.section-intro {
  font-size: var(--text-sm);
  color: var(--muted);
  margin: -0.35rem 0 0.75rem;
}
.php-setup {
  margin: 0;
  padding-left: 1.25rem;
  font-size: var(--text-sm);
  color: var(--muted);
  line-height: 1.45;
}
.php-setup li {
  margin-bottom: 0.65rem;
}
.php-setup li:last-child {
  margin-bottom: 0;
}
.php-setup code {
  color: var(--text);
}
.php-tree {
  margin: 0.4rem 0 0;
  padding: 0.55rem 0.7rem;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  font-size: var(--text-xs);
  line-height: 1.4;
  overflow-x: auto;
  white-space: pre;
}
.tile-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 0.75rem;
}
.tile {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.35rem;
  padding: 1rem 1.1rem;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  text-align: left;
  cursor: pointer;
  transition: border-color 0.15s, box-shadow 0.15s, background 0.15s;
  position: relative;
}
button.tile:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
button.tile:hover:not(:disabled),
a.tile:hover {
  border-color: var(--accent);
  box-shadow: var(--shadow-sm);
  background: var(--surface-elevated);
  text-decoration: none;
}
a.tile {
  text-decoration: none;
  color: inherit;
}
.tile--danger {
  border-color: rgba(220, 38, 38, 0.35);
}
.tile--danger:hover:not(:disabled) {
  border-color: rgba(220, 38, 38, 0.65);
  background: rgba(220, 38, 38, 0.06);
}
.tile--locked {
  opacity: 0.75;
}
.scan-badge {
  position: absolute;
  top: 0.65rem;
  right: 0.65rem;
  font-size: var(--text-xs);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  padding: 0.15rem 0.4rem;
  border-radius: 4px;
  background: var(--surface-2);
  color: var(--muted);
}
.scan-badge--running {
  color: var(--accent);
}
.tile-title {
  font-weight: 600;
  font-size: var(--text-md);
}
.tile-desc {
  font-size: var(--text-xs);
  color: var(--muted);
  line-height: 1.35;
}
.section--danger {
  padding-top: 1.5rem;
  margin-top: 0.5rem;
  border-top: 1px solid var(--border);
  text-align: right;
}
.btn-delete-quiet {
  padding: 0;
  border: none;
  background: none;
  font-family: inherit;
  font-size: var(--text-sm);
  color: var(--muted);
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.btn-delete-quiet:hover:not(:disabled) {
  color: var(--danger);
}
.btn-delete-quiet:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.modal .field {
  margin-top: 1rem;
}
.checkbox-label {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-top: 0.5rem;
  cursor: pointer;
}
.checkbox-label input {
  width: auto;
}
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
  max-width: 480px;
}
.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
  margin-top: 1rem;
}
.switch-hint {
  margin: 0.4rem 0 0;
}
.switch-warn {
  margin-top: 1rem;
}
.switch-warn .delete-list {
  margin-bottom: 0;
}
.delete-list {
  margin: 0.75rem 0;
  padding-left: 1.2rem;
  font-size: var(--text-sm);
}
.muted {
  color: var(--muted);
  font-size: var(--text-sm);
  margin-bottom: 0.75rem;
}
</style>
