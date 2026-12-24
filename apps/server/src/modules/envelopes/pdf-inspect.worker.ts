import { parentPort } from 'node:worker_threads'
import { inspectPdfPages, type InspectResult } from './pdf-inspect'

// Worker entry for bounded PDF inspection (security #85). Bundled to dist/pdf-inspect.worker.js (build.mjs);
// run from source through tsx in dev and tests. One request at a time per worker; see pdf-inspect-pool.ts.

export interface InspectRequest { id: number; bytes: Uint8Array }
export interface InspectReply { id: number; result: InspectResult }

parentPort?.on('message', async (msg: InspectRequest) => {
  let result: InspectResult
  try {
    result = await inspectPdfPages(msg.bytes)
  } catch {
    result = { ok: false, code: 'pdf_invalid', message: 'This file could not be read as a PDF.' }
  }
  parentPort!.postMessage({ id: msg.id, result } satisfies InspectReply)
})
