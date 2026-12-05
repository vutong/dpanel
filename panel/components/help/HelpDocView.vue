<template>
  <div class="help-doc">
    <ul class="guide-list help-intro">
      <li v-for="(line, i) in doc.intro" :key="`i${i}`">{{ line }}</li>
    </ul>
    <details
      v-for="section in doc.sections"
      :id="section.id"
      :key="section.id"
      class="guide-section"
      :open="section.open || section.id === activeAnchor"
    >
      <summary>{{ section.title }}</summary>
      <p v-for="(line, i) in section.text || []" :key="`p${i}`">{{ line }}</p>
      <ul v-if="section.list?.length" class="guide-list">
        <li v-for="(line, i) in section.list" :key="`l${i}`">{{ line }}</li>
      </ul>
      <table v-if="section.table" class="table guide-table">
        <thead>
          <tr>
            <th v-for="(h, i) in section.table.head" :key="`h${i}`">{{ h }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, r) in section.table.rows" :key="`r${r}`">
            <td v-for="(cell, c) in row" :key="`c${c}`">
              <code v-if="c === 0">{{ cell }}</code>
              <template v-else>{{ cell }}</template>
            </td>
          </tr>
        </tbody>
      </table>
      <HelpCodeBlock v-for="(code, i) in section.code || []" :key="`k${i}`" :code="code" />
    </details>
  </div>
</template>

<script setup lang="ts">
import type { HelpDoc } from '~/utils/help/types'

defineProps<{ doc: HelpDoc }>()

const route = useRoute()
/** Open the section linked from a validation error (/help/manifest#services-port). */
const activeAnchor = computed(() => route.hash.replace(/^#/, ''))
</script>

<style scoped>
.help-intro {
  margin: 0.5rem 0 1rem;
}
</style>
