<template>
  <div class="dk-box">
    <ol class="dk-steps">
      <li>
        Copy the public key below.
      </li>
      <li>
        On GitHub open
        <a v-if="addUrl" :href="addUrl" target="_blank" rel="noopener noreferrer">the repository → Settings → Deploy keys → Add deploy key</a>
        <template v-else>the repository → Settings → Deploy keys → Add deploy key</template>,
        paste it and leave <strong>Allow write access</strong> off.
      </li>
      <li><slot name="last-step">Click Deploy. Public repositories do not need the key.</slot></li>
    </ol>
    <pre class="dk-key">{{ publicKey }}</pre>
    <div class="dk-meta">
      <span class="hint">Fingerprint <code>{{ fingerprint }}</code></span>
      <button type="button" class="btn btn-ghost btn-sm" @click="copyText(publicKey)">
        {{ copyFeedback || 'Copy key' }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
/** Public half of a site's read-only SSH deploy key + how to add it on GitHub. */
defineProps<{ publicKey: string; fingerprint: string; addUrl?: string | null }>()
const { copyFeedback, copyText } = useCopyText()
</script>

<style scoped>
.dk-box {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg-subtle);
}
.dk-steps {
  margin: 0;
  padding-left: 1.1rem;
  font-size: var(--text-xs);
  line-height: 1.5;
}
.dk-key {
  margin: 0;
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  white-space: pre-wrap;
  word-break: break-all;
}
.dk-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}
.hint {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--muted);
}
.hint code {
  word-break: break-all;
}
</style>
