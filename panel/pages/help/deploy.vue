<template>
  <div class="help-page">
    <h1>{{ t('nav.help.deploy') }}</h1>
    <HelpDocView :doc="content.deploy" />
  </div>
</template>

<script setup lang="ts">
const { t } = useI18n()
const content = useHelpContent()

useHead(() => ({ title: `${t('nav.help.deploy')} — dpanel` }))
</script>

<style scoped>
.help-page {
  max-width: 920px;
}
</style>
