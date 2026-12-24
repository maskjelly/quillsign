import type { FullConfig } from '@playwright/test'
import { startInstance } from '../tools/instance.ts'

// Starts the isolated instance for this run (see playwright.config.ts). The returned function is the
// teardown: stops the server and deletes the temp run dir unless E2E_KEEP=1.
export default async function globalSetup(_config: FullConfig) {
  if (process.env.E2E_MANAGED !== '1') {
    const url = `${process.env.E2E_BASE_URL}/api/health`
    const res = await fetch(url).catch((err: unknown) => {
      throw new Error(`E2E_BASE_URL is set but ${url} is unreachable: ${String(err)}`)
    })
    if (!res.ok) throw new Error(`${url} -> ${res.status}`)
    if (!process.env.E2E_DATA_DIR) console.warn('[e2e] E2E_DATA_DIR is not set: outbox helpers will fail')
    return
  }

  const instance = await startInstance({
    port: Number(process.env.E2E_PORT),
    ...(process.env.E2E_DATA_DIR && { dataDir: process.env.E2E_DATA_DIR }),
  })
  // Inherited by the workers (they start after global setup).
  process.env.E2E_DATA_DIR = instance.dataDir
  process.env.E2E_RUN_DIR = instance.runDir
  return async () => {
    await instance.stop()
  }
}
