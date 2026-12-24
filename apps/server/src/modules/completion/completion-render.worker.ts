import { sha256Hex } from '@quillsign/core'
import { assembleCompletedPdf, buildCertificate, type AssembleInput } from '@quillsign/core/completion'
import { PdfFlattenError } from '@quillsign/core/pdf/errors'
import { serveWorker } from '../../platform/workers/serve'
import { sealPdf, type SealRequest } from '../seal/pades'

// Worker entry for bounded completion rendering (#154): stamp + flatten + merge the originals, append the
// certificate, hash, and build the standalone certificate. Bundled to dist/completion-render.worker.js
// (build.mjs); run from source through tsx in dev and tests. See render-pool.ts.
//
// PAdES seal (modules/seal): when `seal` is given, both PDFs are sealed here, as the last change to their bytes and
// before they are hashed. It has to happen in the worker, not on the main thread after it returns: the standalone
// certificate prints the completed PDF's SHA-256, which must be the hash of the sealed bytes we store; and
// signing re-serialises the whole PDF, which belongs under the worker's heap cap and deadline.

export type RenderRequest = Omit<AssembleInput, 'onWarning'> & { seal?: SealRequest | null }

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
      const seal = (bytes: Uint8Array) => (req.seal ? sealPdf(bytes, req.seal) : bytes)
      const completedBytes = await seal(await assembleCompletedPdf({ ...req, onWarning: (m) => warnings.push(m) }))
      const completedSha256 = await sha256Hex(completedBytes)
      const standalone = await buildCertificate(
        { ...req.certificate, completedSha256 },
        { fonts: req.fonts, ...req.certificateOptions },
      )
      const certificateBytes = await seal(standalone.bytes)
      return {
        ok: true,
        completedBytes,
        completedSha256,
        certificateBytes,
        certificateSha256: await sha256Hex(certificateBytes),
        warnings,
      }
    } catch (err) {
      return { ok: false, error: failure(err), warnings }
    }
  },
  (err) => ({ ok: false, error: failure(err), warnings: [] }),
)
