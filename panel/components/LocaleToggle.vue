<template>
  <IconButton icon="languages" :title="nextLabel" @click="toggle" />
</template>

<script setup lang="ts">
// Switch en ↔ vi. Choice persists in cookie `dpanel_locale` (nuxt.config.ts i18n.detectBrowserLanguage).
const { locale, setLocale, t } = useI18n()

const nextLocale = computed<'en' | 'vi'>(() => (locale.value === 'vi' ? 'en' : 'vi'))
const nextLabel = computed(() => t(`locale.switchTo.${nextLocale.value}`))

async function toggle() {
  await setLocale(nextLocale.value)
}
</script>
