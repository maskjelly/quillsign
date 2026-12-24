import { defineConfig } from '@playwright/test'

// Black-box API QA suite (task #104). Runs against an ALREADY RUNNING server; no browser, no webServer.
// Start one first (cloud mode so Free-plan quotas apply), e.g. from apps/server:
//   NODE_ENV=test PORT=8877 APP_URL=http://127.0.0.1:8877 DATA_DIR=.data/qa-api MAIL_DRIVER=outbox \
//   RATE_LIMIT=off QUILLSIGN_MODE=cloud tsx src/main.ts
// then:  cd e2e && QA_API_URL=http://127.0.0.1:8877 QA_DATA_DIR=.data/qa-api npx playwright test -c api/playwright.config.ts
// QA_DATA_DIR (relative to the repo root) must be the server's DATA_DIR: tests read the dev outbox there.
export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.ts$/,
  // Serial by default so SQLite lock errors (covered by concurrency.spec.ts) don't mask functional results.
  fullyParallel: false,
  workers: Number(process.env.QA_WORKERS ?? 1),
  timeout: 60_000,
  reporter: [['list'], ['json', { outputFile: '../test-results/api-qa.json' }]],
})
