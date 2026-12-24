// Where the instance under test lives. Set by playwright.config.ts + global-setup.ts (or by you, for an
// already-running instance: E2E_BASE_URL + E2E_DATA_DIR). See docs/TESTING.md.
import path from 'node:path'
import { repoRoot } from '../../tools/instance.ts'

export interface InstanceInfo {
  /** e.g. http://127.0.0.1:53817 (no trailing slash). */
  baseURL: string
  /** DATA_DIR of the server; the dev outbox is <dataDir>/outbox. Null when testing an external instance without E2E_DATA_DIR. */
  dataDir: string | null
}

export function instanceInfo(): InstanceInfo {
  const baseURL = process.env.E2E_BASE_URL?.replace(/\/+$/, '')
  if (!baseURL) throw new Error('E2E_BASE_URL is not set: run tests through playwright.config.ts (pnpm test:e2e)')
  const dataDir = process.env.E2E_DATA_DIR ? path.resolve(repoRoot, process.env.E2E_DATA_DIR) : null
  return { baseURL, dataDir }
}

export function requireDataDir(dataDir?: string | null): string {
  const dir = dataDir ?? instanceInfo().dataDir
  if (!dir) throw new Error('No DATA_DIR known: set E2E_DATA_DIR to the server DATA_DIR to read the outbox')
  return dir
}
