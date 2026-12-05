<template>
  <div class="help-page">
    <h1>{{ t('nav.help.manifest') }}</h1>
    <HelpDocView :doc="content.manifest" />
  </div>
</template>

<script setup lang="ts">
const { t } = useI18n()
const content = useHelpContent()

useHead(() => ({ title: `${t('nav.help.manifest')} — dpanel` }))
</script>

<style scoped>
.help-page {
  max-width: 920px;
}
</style>
