import { defineConfig } from 'vitest/config'

// Unit tests for pure server utils (manifest validation, naming, crypto, webhook signature).
// Run: npm test
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node'
  }
})
