<template>
  <NuxtLink
    :to="to"
    :class="sub ? 'nav-link nav-link--sub' : 'nav-link nav-link--main'"
    :exact-active-class="exact ? 'router-link-active' : undefined"
    :active-class="exact ? 'nav-link--never' : 'router-link-active'"
  >
    <AppIcon :name="icon" :size="sub ? 16 : 18" class="nav-icon" />
    <span class="nav-label">{{ label }}</span>
  </NuxtLink>
</template>

<script setup lang="ts">
withDefaults(
  defineProps<{
    to: string
    icon: string
    label: string
    sub?: boolean
    /** Highlight only on exact match (e.g. /help vs /help/runtimes). */
    exact?: boolean
  }>(),
  { sub: true, exact: false }
)
</script>

<style scoped>
.nav-link {
  display: flex;
  align-items: center;
}

.nav-icon {
  flex-shrink: 0;
}

.nav-label {
  line-height: 1.2;
}
</style>
