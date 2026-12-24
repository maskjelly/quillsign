import { PdfFlattenError } from '@quillsign/core/pdf/errors'
import { BoundedWorkerPool, envLimit, PoolLimitError, type PoolLimits } from '../../platform/workers/bounded-pool'
import type { RenderFailure, RenderReply, RenderRequest } from './completion-render.worker'

// Bounded completion rendering (#154, rest of security #85): stamping, form flattening, merging and the
// certificate run in worker threads with a heap cap and a deadline, at most poolSize envelopes at a time, so a
// large envelope can neither block the event loop nor exhaust process memory. Inputs are already capped per
// envelope (20 documents, 5000 pages, 4x MAX_UPLOAD_MB; envelopes/documents.ts). Mechanics:
// platform/workers/bounded-pool.ts.

export const DEFAULT_RENDER_LIMITS: PoolLimits = {
  poolSize: 2,
  // Completion is a background step with its own retry job: queue generously rather than fail fast.
  maxQueue: 64,
  // Well inside COMPLETION_LEASE_MS (10 min), so a killed render releases its lease long before it expires.
  // COMPLETION_RENDER_DEADLINE_MS: operator override (and test headroom, apps/server/vitest.config.ts).
  deadlineMs: envLimit('COMPLETION_RENDER_DEADLINE_MS', 120_000),
  resourceLimits: { maxOldGenerationSizeMb: 1024, maxYoungGenerationSizeMb: 64, stackSizeMb: 4 },
}

/**
 * The render was refused (queue full) or killed (deadline, heap cap, worker crash). Transient from the
 * completion lease's point of view: the attempt is released and retried like any other render error.
 */
export class CompletionRenderLimitError extends Error {
  readonly reason: PoolLimitError['reason']
  constructor(cause: PoolLimitError) {
    super(`completion render failed: ${cause.message}`, { cause })
    this.name = 'CompletionRenderLimitError'
    this.reason = cause.reason
  }
}

export interface RenderResult {
  completedBytes: Uint8Array
  completedSha256: string
  certificateBytes: Uint8Array
  certificateSha256: string
}

/** Re-create the worker's error on this thread: PdfFlattenError keeps its class (#117 maps it to a permanent failure). */
function toError(f: RenderFailure): Error {
  if (f.kind === 'flatten') return new PdfFlattenError(f.documentIndex, f.message)
  const err = new Error(f.message)
  err.name = f.name
  return err
}

export class CompletionRenderPool {
  private readonly pool: BoundedWorkerPool<RenderRequest, RenderReply>

  constructor(limits: PoolLimits = DEFAULT_RENDER_LIMITS) {
    this.pool = new BoundedWorkerPool({ moduleUrl: import.meta.url, name: 'completion-render.worker' }, limits)
  }

  /**
   * assembleCompletedPdf + standalone certificate (with the completed PDF's hash) + both digests, off-thread.
   * Inputs are copied (structured clone), never transferred: the caller's buffers stay usable.
   */
  async render(input: RenderRequest, onWarning?: (message: string) => void): Promise<RenderResult> {
    let reply: RenderReply
    try {
      reply = await this.pool.run(input)
    } catch (err) {
      if (err instanceof PoolLimitError) throw new CompletionRenderLimitError(err)
      throw err
    }
    for (const w of reply.warnings) onWarning?.(w)
    if (!reply.ok) throw toError(reply.error)
    const { completedBytes, completedSha256, certificateBytes, certificateSha256 } = reply
    return { completedBytes, completedSha256, certificateBytes, certificateSha256 }
  }

  /** Terminate every idle worker (tests, shutdown). */
  close(): Promise<void> {
    return this.pool.close()
  }
}

let shared: CompletionRenderPool | null = null

/** Render a completed envelope in the shared bounded pool. */
export function renderCompletionBounded(input: RenderRequest, onWarning?: (message: string) => void): Promise<RenderResult> {
  shared ??= new CompletionRenderPool()
  return shared.render(input, onWarning)
}
