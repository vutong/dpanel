<template>
  <div class="help-page">
    <h1>{{ t('nav.help.runtimes') }}</h1>
    <p class="muted help-lead">{{ t('help.runtimesLead') }}</p>

    <div class="runtime-grid">
      <NuxtLink
        v-for="r in runtimes"
        :key="r.id"
        :to="`/help/runtimes/${r.id}`"
        class="card runtime-card"
      >
        <span :class="runtimeBadgeClass(r.id)">{{ r.label }}</span>
        <span class="runtime-summary">{{ content.runtimes[r.id]?.summary }}</span>
      </NuxtLink>
    </div>
  </div>
</template>

<script setup lang="ts">
const { t } = useI18n()
const content = useHelpContent()
const runtimes = computed(() => availableRuntimes().filter((r) => content.value.runtimes[r.id]))

useHead(() => ({ title: `${t('nav.help.runtimes')} — dpanel` }))
</script>

<style scoped>
.help-page {
  max-width: 920px;
}

.help-lead {
  margin: 0.5rem 0 1rem;
}

.runtime-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 0.85rem;
}

.runtime-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.55rem;
  color: var(--text);
  transition:
    border-color 0.15s,
    box-shadow 0.15s;
}

.runtime-card:hover {
  border-color: var(--accent);
  box-shadow: var(--shadow-md);
  text-decoration: none;
}

.runtime-summary {
  color: var(--muted);
}
</style>
