import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { Worker, type ResourceLimits } from 'node:worker_threads'
import type { PageInfo } from '@quillsign/core'
import { AppError } from '../../platform/errors'
import type { InspectResult } from './pdf-inspect'
import type { InspectReply } from './pdf-inspect.worker'

// Bounded PDF inspection (security #85): uploads are parsed in a small pool of worker threads, each with a
// V8 heap cap and a per-file deadline, at most POOL_SIZE at a time, so a hostile PDF can neither block the
// request thread nor exhaust process memory. A worker that times out or dies is replaced; idle workers are
// unref'd and never keep the process alive.

export interface InspectLimits {
  /** Parallel inspections (and live workers). */
  poolSize: number
  /** Uploads allowed to wait for a free worker before new ones are turned away. */
  maxQueue: number
  /** Wall-clock budget for one file. */
  deadlineMs: number
  resourceLimits: ResourceLimits
}

export const DEFAULT_INSPECT_LIMITS: InspectLimits = {
  poolSize: 2,
  maxQueue: 16,
  deadlineMs: 15_000,
  resourceLimits: { maxOldGenerationSizeMb: 512, maxYoungGenerationSizeMb: 64, stackSizeMb: 4 },
}

/** Source (.ts, dev/tests): run the worker through tsx. Bundle: dist/pdf-inspect.worker.js beside dist/main.js. */
function workerEntry(): { url: URL; execArgv?: string[] } {
  const self = import.meta.url
  if (/\.ts$/.test(new URL(self).pathname)) {
    const tsx = pathToFileURL(createRequire(self).resolve('tsx')).href
    return { url: new URL('./pdf-inspect.worker.ts', self), execArgv: ['--import', tsx] }
  }
  return { url: new URL('./pdf-inspect.worker.js', self) }
}

const tooComplex = () => new AppError('pdf_invalid', 'This PDF is too large or complex to process. Try saving a smaller copy.')

export class PdfInspectPool {
  private readonly idle: Worker[] = []
  private live = 0
  private active = 0
  private readonly waiting: (() => void)[] = []
  private nextId = 1
  private readonly limits: InspectLimits

  constructor(limits: InspectLimits = DEFAULT_INSPECT_LIMITS) {
    this.limits = limits
  }

  async inspect(bytes: Uint8Array): Promise<PageInfo[]> {
    await this.acquire()
    try {
      const result = await this.runOnce(bytes)
      if (!result.ok) throw new AppError(result.code, result.message)
      return result.pages
    } finally {
      this.release()
    }
  }

  /** Terminate every worker (tests, shutdown). */
  async close(): Promise<void> {
    const all = this.idle.splice(0)
    await Promise.all(all.map((w) => w.terminate()))
  }

  private acquire(): Promise<void> {
    if (this.active < this.limits.poolSize) {
      this.active++
      return Promise.resolve()
    }
    if (this.waiting.length >= this.limits.maxQueue) {
      throw new AppError('rate_limited', 'Too many documents are being processed right now. Please try again in a moment.', undefined, { 'Retry-After': '5' })
    }
    return new Promise((resolve) => this.waiting.push(resolve)) // the slot is handed over by release()
  }

  private release(): void {
    const next = this.waiting.shift()
    if (next) next()
    else this.active--
  }

  private spawn(): Worker {
    const { url, execArgv } = workerEntry()
    const w = new Worker(url, { resourceLimits: this.limits.resourceLimits, ...(execArgv ? { execArgv } : {}) })
    this.live++
    w.once('exit', () => {
      this.live--
      const i = this.idle.indexOf(w)
      if (i >= 0) this.idle.splice(i, 1)
    })
    return w
  }

  private runOnce(bytes: Uint8Array): Promise<InspectResult> {
    const worker = this.idle.pop() ?? this.spawn()
    worker.ref()
    const id = this.nextId++
    return new Promise<InspectResult>((resolve, reject) => {
      let settled = false
      const done = (keep: boolean, settle: () => void) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        worker.off('message', onMessage)
        worker.off('error', onError)
        worker.off('exit', onExit)
        if (keep) {
          worker.unref()
          this.idle.push(worker)
        } else {
          void worker.terminate()
        }
        settle()
      }
      const onMessage = (msg: InspectReply) => {
        if (msg.id === id) done(true, () => resolve(msg.result))
      }
      // ERR_WORKER_OUT_OF_MEMORY and other fatal worker errors: the file blew the heap cap.
      const onError = () => done(false, () => reject(tooComplex()))
      const onExit = () => done(false, () => reject(tooComplex()))
      const timer = setTimeout(() => done(false, () => reject(tooComplex())), this.limits.deadlineMs)
      worker.on('message', onMessage)
      worker.once('error', onError)
      worker.once('exit', onExit)
      const copy = bytes.slice() // the caller keeps its bytes (they are stored next); the copy is transferred
      worker.postMessage({ id, bytes: copy }, [copy.buffer])
    })
  }
}

let shared: PdfInspectPool | null = null

/** Validate and inspect PDF bytes in the shared bounded pool. */
export function inspectPdfBounded(bytes: Uint8Array): Promise<PageInfo[]> {
  shared ??= new PdfInspectPool()
  return shared.inspect(bytes)
}
