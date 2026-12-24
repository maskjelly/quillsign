import { mkdtempSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { defineConfig, devices } from '@playwright/test'

// E2E against the built server on an isolated port + temp DATA_DIR (docs/ARCHITECTURE.md §13).
// Run `pnpm build` first. Task #39 extends this (global setup/teardown, outbox helpers, screenshots project).
const port = Number(process.env.E2E_PORT ?? 4700)
const dataDir = process.env.E2E_DATA_DIR ?? mkdtempSync(path.join(os.tmpdir(), 'quillsign-e2e-'))
const baseURL = `http://127.0.0.1:${port}`
process.env.E2E_DATA_DIR = dataDir

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  reporter: [['list']],
  use: { baseURL, trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } } },
  ],
  webServer: {
    command: 'node ../apps/server/dist/main.js',
    url: `${baseURL}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      NODE_ENV: 'test',
      PORT: String(port),
      HOST: '127.0.0.1',
      APP_URL: baseURL,
      DATA_DIR: dataDir,
      MAIL_DRIVER: 'outbox',
      RATE_LIMIT: 'off',
      LOG_LEVEL: 'warn',
    },
  },
})
