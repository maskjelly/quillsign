import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    testTimeout: 20_000,
    hookTimeout: 30_000,
    // PDF worker pools (platform/workers): parallel test files share few CPUs, so give the per-job deadlines
    // headroom; worker startup is never counted against them. Tests that exercise a deadline pass their own.
    env: { PDF_INSPECT_DEADLINE_MS: '60000', COMPLETION_RENDER_DEADLINE_MS: '120000' },
  },
})
