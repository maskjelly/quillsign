import { defineConfig, devices } from '@playwright/test'
import { freePortSync } from '../tools/instance.ts'

// E2E against an isolated production build (docs/TESTING.md, ARCHITECTURE.md §13).
// Each run: its own free port (or E2E_PORT), its own temp DATA_DIR, a snapshot of the build. Several
// agents can run this at the same time. global-setup.ts builds if stale and starts the server.
//
// E2E_BASE_URL set by you (without E2E_MANAGED) = test an already-running instance instead; also set
// E2E_DATA_DIR to its DATA_DIR so outbox helpers work.
//
// This file is evaluated again in every worker; the env set here and in global setup is inherited, so
// all workers agree on one instance.
if (!process.env.E2E_BASE_URL || process.env.E2E_MANAGED === '1') {
  process.env.E2E_MANAGED = '1'
  process.env.E2E_PORT ||= String(freePortSync())
  process.env.E2E_BASE_URL = `http://127.0.0.1:${process.env.E2E_PORT}`
}
const baseURL = process.env.E2E_BASE_URL

const desktop = { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } }
const mobile = { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } }
// Screenshot scenarios (screenshots/*.shot.ts) only run via `pnpm screenshots` (E2E_SCREENSHOTS=1).
const screenshots = process.env.E2E_SCREENSHOTS === '1'

export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  globalSetup: './global-setup.ts',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: { baseURL, trace: 'retain-on-failure' },
  projects: screenshots
    ? [
        { name: 'screenshots-desktop', testDir: './screenshots', testMatch: /\.shot\.ts$/, use: { ...desktop, deviceScaleFactor: 2 } },
        { name: 'screenshots-mobile', testDir: './screenshots', testMatch: /\.shot\.ts$/, use: { ...mobile, deviceScaleFactor: 3 } },
      ]
    : [
        { name: 'chromium', use: desktop },
        { name: 'mobile', use: mobile },
      ],
})
