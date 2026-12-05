<template>
  <div class="help-page">
    <h1>{{ t('help.chooser.title') }}</h1>
    <p class="muted help-lead">{{ t('help.chooser.lead') }}</p>

    <div class="card">
      <table class="table guide-table">
        <thead>
          <tr>
            <th>{{ t('help.chooser.project') }}</th>
            <th>{{ t('help.chooser.runtime') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.runtime">
            <td>{{ row.project }}</td>
            <td>
              <NuxtLink :to="`/help/runtimes/${row.runtime}`" :class="runtimeBadgeClass(row.runtime)">
                {{ runtimeLabel(row.runtime) }}
              </NuxtLink>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <h2 class="help-h2">{{ t('help.quickStart') }}</h2>
    <ol class="guide-list">
      <li v-for="(step, i) in content.quickStart" :key="i">{{ step }}</li>
    </ol>

    <p class="help-more">
      <NuxtLink to="/help/runtimes">{{ t('help.allRuntimes') }}</NuxtLink>
      ·
      <NuxtLink to="/help/manifest">{{ t('nav.help.manifest') }}</NuxtLink>
      ·
      <NuxtLink to="/help/deploy">{{ t('nav.help.deploy') }}</NuxtLink>
    </p>
  </div>
</template>

<script setup lang="ts">
const { t } = useI18n()
const content = useHelpContent()

// Only rows whose runtime is available (help-menu.md §6.1 — no "coming soon").
const rows = computed(() =>
  content.value.chooser.filter((row) => getRuntimeInfo(row.runtime)?.available)
)

useHead(() => ({ title: `${t('help.chooser.title')} — dpanel` }))
</script>

<style scoped>
.help-page {
  max-width: 920px;
}

.help-lead {
  margin: 0.5rem 0 1rem;
}

.help-h2 {
  margin-top: 1.5rem;
}

.help-more {
  margin-top: 1.25rem;
}
</style>
