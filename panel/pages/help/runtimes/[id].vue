<template>
  <div class="help-page">
    <nav class="help-crumb">
      <NuxtLink to="/help/runtimes">← {{ t('nav.help.runtimes') }}</NuxtLink>
    </nav>

    <template v-if="info && info.available && runtime">
      <h1 class="help-title">
        {{ info.label }}
        <span :class="runtimeBadgeClass(info.id)">{{ info.id }}</span>
      </h1>
      <HelpRuntimeView :runtime="runtime" :open-troubleshooting="route.hash === '#troubleshooting'" />
    </template>

    <div v-else class="card">
      <h1>{{ t('help.notAvailable') }}</h1>
      <p class="muted help-lead">{{ t('help.notAvailableText') }}</p>
      <NuxtLink to="/help/runtimes" class="btn btn-ghost">{{ t('help.allRuntimes') }}</NuxtLink>
    </div>
  </div>
</template>

<script setup lang="ts">
const { t } = useI18n()
const route = useRoute()
const content = useHelpContent()

const id = computed(() => String(route.params.id || '').toLowerCase())
const info = computed(() => getRuntimeInfo(id.value))
const runtime = computed(() => (info.value ? content.value.runtimes[info.value.id] : undefined))

useHead(() => ({ title: `${info.value?.label || t('help.notAvailable')} — dpanel` }))
</script>

<style scoped>
.help-page {
  max-width: 920px;
}

.help-crumb {
  margin-bottom: 0.75rem;
}

.help-title {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  margin-bottom: 1rem;
}

.help-lead {
  margin: 0.5rem 0 1rem;
}
</style>
