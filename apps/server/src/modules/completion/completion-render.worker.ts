import { sha256Hex } from '@quillsign/core'
import { assembleCompletedPdf, buildCertificate, type AssembleInput } from '@quillsign/core/completion'
import { PdfFlattenError } from '@quillsign/core/pdf/errors'
import { serveWorker } from '../../platform/workers/serve'

// Worker entry for bounded completion rendering (#154): stamp + flatten + merge the originals, append the
// certificate, hash, and build the standalone certificate. Bundled to dist/completion-render.worker.js
// (build.mjs); run from source through tsx in dev and tests. See render-pool.ts.

export type RenderRequest = Omit<AssembleInput, 'onWarning'>

export type RenderReply =
  | {
      ok: true
      completedBytes: Uint8Array
      completedSha256: string
      certificateBytes: Uint8Array
      certificateSha256: string
      warnings: string[]
    }
  | { ok: false; error: RenderFailure; warnings: string[] }

/** Errors cannot cross the thread boundary as instances; the pool re-creates them from this. */
export type RenderFailure =
  | { kind: 'flatten'; documentIndex: number; message: string }
  | { kind: 'error'; name: string; message: string }

function failure(err: unknown): RenderFailure {
  if (err instanceof PdfFlattenError) return { kind: 'flatten', documentIndex: err.documentIndex, message: err.message }
  if (err instanceof Error) return { kind: 'error', name: err.name, message: err.message }
  return { kind: 'error', name: 'Error', message: String(err) }
}

serveWorker<RenderRequest, RenderReply>(
  async (req) => {
    const warnings: string[] = []
    try {
      const completedBytes = await assembleCompletedPdf({ ...req, onWarning: (m) => warnings.push(m) })
      const completedSha256 = await sha256Hex(completedBytes)
      const standalone = await buildCertificate(
        { ...req.certificate, completedSha256 },
        { fonts: req.fonts, ...req.certificateOptions },
      )
      return {
        ok: true,
        completedBytes,
        completedSha256,
        certificateBytes: standalone.bytes,
        certificateSha256: await sha256Hex(standalone.bytes),
        warnings,
      }
    } catch (err) {
      return { ok: false, error: failure(err), warnings }
    }
  },
  (err) => ({ ok: false, error: failure(err), warnings: [] }),
)
