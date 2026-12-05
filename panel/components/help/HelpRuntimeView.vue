<template>
  <div class="help-runtime">
    <details open class="guide-section">
      <summary>{{ t('help.section.summary') }}</summary>
      <p>{{ runtime.summary }}</p>
    </details>

    <details open class="guide-section">
      <summary>{{ t('help.section.useFor') }}</summary>
      <ul class="guide-list">
        <li v-for="(line, i) in runtime.useFor" :key="`u${i}`">{{ line }}</li>
      </ul>
      <p class="help-sub">{{ t('help.section.notFor') }}</p>
      <ul class="guide-list">
        <li v-for="(line, i) in runtime.notFor" :key="`n${i}`">{{ line }}</li>
      </ul>
    </details>

    <details open class="guide-section">
      <summary>{{ t('help.section.repoNeeds') }}</summary>
      <ul class="guide-list">
        <li v-for="(line, i) in runtime.repoNeeds" :key="`r${i}`">{{ line }}</li>
      </ul>
    </details>

    <details open class="guide-section">
      <summary>{{ t('help.section.setup') }}</summary>
      <ol class="guide-list">
        <li v-for="(step, i) in runtime.setup" :key="`s${i}`">
          <strong>{{ step.title }}</strong>
          <span v-if="step.text"> — {{ step.text }}</span>
          <HelpCodeBlock v-if="step.code" :code="step.code" />
        </li>
      </ol>
    </details>

    <details class="guide-section">
      <summary>{{ t('help.section.portEnv') }}</summary>
      <table class="table guide-table">
        <tbody>
          <tr>
            <th>{{ t('help.section.port') }}</th>
            <td>{{ runtime.port }}</td>
          </tr>
          <tr>
            <th>{{ t('help.section.env') }}</th>
            <td>{{ runtime.env }}</td>
          </tr>
        </tbody>
      </table>
    </details>

    <details class="guide-section">
      <summary>{{ t('help.section.deploy') }}</summary>
      <ul class="guide-list">
        <li v-for="(line, i) in runtime.deploy" :key="`d${i}`">{{ line }}</li>
      </ul>
    </details>

    <details id="troubleshooting" class="guide-section" :open="openTroubleshooting">
      <summary>{{ t('help.section.troubleshooting') }}</summary>
      <table class="table guide-table">
        <thead>
          <tr>
            <th>{{ t('help.problem') }}</th>
            <th>{{ t('help.fix') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, i) in runtime.troubleshooting" :key="`t${i}`">
            <td>{{ row.problem }}</td>
            <td>{{ row.fix }}</td>
          </tr>
        </tbody>
      </table>
    </details>
  </div>
</template>

<script setup lang="ts">
import type { HelpRuntime } from '~/utils/help/types'

defineProps<{
  runtime: HelpRuntime
  /** Open the Troubleshooting section (when linked with #troubleshooting). */
  openTroubleshooting?: boolean
}>()

const { t } = useI18n()
</script>

<style scoped>
.help-sub {
  font-weight: 600;
}
</style>
