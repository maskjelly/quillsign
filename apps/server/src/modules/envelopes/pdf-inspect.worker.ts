import { serveWorker } from '../../platform/workers/serve'
import { inspectPdfPages, type InspectResult } from './pdf-inspect'

// Worker entry for bounded PDF inspection (security #85). Bundled to dist/pdf-inspect.worker.js (build.mjs);
// run from source through tsx in dev and tests. One request at a time per worker; see pdf-inspect-pool.ts.

export interface InspectRequest { bytes: Uint8Array }

serveWorker<InspectRequest, InspectResult>(
  (req) => inspectPdfPages(req.bytes),
  () => ({ ok: false, code: 'pdf_invalid', message: 'This file could not be read as a PDF.' }),
)
