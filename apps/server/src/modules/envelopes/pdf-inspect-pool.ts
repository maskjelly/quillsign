import type { PageInfo } from '@quillsign/core'
import { AppError } from '../../platform/errors'
import { BoundedWorkerPool, envLimit, PoolLimitError, type PoolLimits } from '../../platform/workers/bounded-pool'
import type { InspectResult } from './pdf-inspect'
import type { InspectRequest } from './pdf-inspect.worker'

// Bounded PDF inspection (security #85): uploads are parsed in a small pool of worker threads, each with a
// V8 heap cap and a per-file deadline, at most poolSize at a time, so a hostile PDF can neither block the
// request thread nor exhaust process memory. Pool mechanics: platform/workers/bounded-pool.ts.

export type InspectLimits = PoolLimits

export const DEFAULT_INSPECT_LIMITS: InspectLimits = {
  poolSize: 2,
  maxQueue: 16,
  // PDF_INSPECT_DEADLINE_MS: operator override (and test headroom, apps/server/vitest.config.ts).
  deadlineMs: envLimit('PDF_INSPECT_DEADLINE_MS', 15_000),
  resourceLimits: { maxOldGenerationSizeMb: 512, maxYoungGenerationSizeMb: 64, stackSizeMb: 4 },
}

const tooComplex = () => new AppError('pdf_invalid', 'This PDF is too large or complex to process. Try saving a smaller copy.')
const retryLater = (message: string) => new AppError('rate_limited', message, undefined, { 'Retry-After': '5' })

/**
 * Only a worker that died on the file (heap cap) says the PDF is too complex. A full queue, a worker that did
 * not start, or a blown deadline is load, not proof the file is bad: the client gets a retryable 429.
 */
function limitError(err: PoolLimitError): AppError {
  switch (err.reason) {
    case 'crashed':
      return tooComplex()
    case 'timeout':
      return retryLater('Processing this PDF took too long. Please try again in a moment, or upload a smaller copy.')
    case 'busy':
    case 'startup':
      return retryLater('Too many documents are being processed right now. Please try again in a moment.')
  }
}

export class PdfInspectPool {
  private readonly pool: BoundedWorkerPool<InspectRequest, InspectResult>

  constructor(limits: InspectLimits = DEFAULT_INSPECT_LIMITS) {
    this.pool = new BoundedWorkerPool({ moduleUrl: import.meta.url, name: 'pdf-inspect.worker' }, limits)
  }

  async inspect(bytes: Uint8Array): Promise<PageInfo[]> {
    const copy = bytes.slice() // the caller keeps its bytes (they are stored next); the copy is transferred
    let result: InspectResult
    try {
      result = await this.pool.run({ bytes: copy }, [copy.buffer])
    } catch (err) {
      if (err instanceof PoolLimitError) throw limitError(err)
      throw err
    }
    if (!result.ok) throw new AppError(result.code, result.message)
    return result.pages
  }

  /** Terminate every worker (tests, shutdown). */
  close(): Promise<void> {
    return this.pool.close()
  }
}

let shared: PdfInspectPool | null = null

/** Validate and inspect PDF bytes in the shared bounded pool. */
export function inspectPdfBounded(bytes: Uint8Array): Promise<PageInfo[]> {
  shared ??= new PdfInspectPool()
  return shared.inspect(bytes)
}
