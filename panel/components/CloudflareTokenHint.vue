<template>
  <p>
    <b>Cloudflare API Token:</b>{{ ' ' }}
    <a class="token-link" :href="url" target="_blank" rel="noopener noreferrer">API Tokens</a>{{ ' ' }}
    <IconButton
      class="copy-link"
      :icon="copyFeedback ? 'check' : 'copy'"
      :title="copyFeedback || 'Copy link'"
      :size="12"
      @click="copyText(url)"
    />
    → Create Token → Start from scratch → Start with an Account policy → choose the account → search "tunnel" →
    Cloudflare Tunnel → Edit.
  </p>
</template>

<script setup lang="ts">
/** Where to create the API token for the catch-all rule; opens the account that owns the tunnel when known. */
const props = defineProps<{ accountTag?: string }>()

const { copyFeedback, copyText } = useCopyText()

const url = computed(() =>
  /^[0-9a-f]{32}$/i.test(props.accountTag || '')
    ? `https://dash.cloudflare.com/${props.accountTag}/settings/profile/api-tokens`
    : 'https://dash.cloudflare.com/profile/api-tokens'
)
</script>

<style scoped>
.token-link:hover {
  text-decoration: none;
}
/* Plain inline icon: no box, also on hover. */
p .copy-link,
p .copy-link:hover:not(:disabled) {
  width: 1.35rem;
  height: 1.35rem;
  border: 0;
  background: none;
  vertical-align: middle;
}
</style>
