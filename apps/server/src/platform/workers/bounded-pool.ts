import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Worker, type ResourceLimits, type Transferable } from 'node:worker_threads'
import { WORKER_READY, type WorkerReply, type WorkerRequest } from './serve'

// Bounded worker pool (security #85, #154): CPU- and memory-heavy PDF work (upload inspection, completion
// stamping) runs in a small pool of worker threads, each with a V8 heap cap and a per-job deadline, at most
// poolSize at a time with a bounded wait queue, so a hostile or huge PDF can neither block the event loop nor
// exhaust process memory. A worker that times out, runs out of memory or dies is terminated and replaced;
// idle workers are unref'd and never keep the process alive. Callers map PoolLimitError to their own errors.

export interface PoolLimits {
  /** Parallel jobs (and live workers). */
  poolSize: number
  /** Jobs allowed to wait for a free worker before new ones are turned away (PoolLimitError 'busy'). */
  maxQueue: number
  /** Wall-clock budget for one job. */
  deadlineMs: number
  resourceLimits: ResourceLimits
  /** How long a fresh worker may take to load its module graph (tsx compiles it from source in dev/tests). */
  startupMs?: number
}

const DEFAULT_STARTUP_MS = 60_000

/** A positive integer from the environment (operator / test override for a limit), else `fallback`. */
export function envLimit(name: string, fallback: number): number {
  const n = Number(process.env[name])
  return Number.isInteger(n) && n > 0 ? n : fallback
}

/**
 * busy: queue full; startup: a new worker did not come up (load, not the input's fault); timeout: the job
 * blew its deadline (measured from hand-off to a ready worker, never including worker startup); crashed: the
 * worker died mid-job (heap cap / ERR_WORKER_OUT_OF_MEMORY or another fatal error).
 */
export type PoolLimitReason = 'busy' | 'startup' | 'timeout' | 'crashed'

/** A job was refused (queue full) or killed (deadline, heap cap, worker crash). */
export class PoolLimitError extends Error {
  readonly reason: PoolLimitReason
  constructor(reason: PoolLimitReason, message: string) {
    super(message)
    this.name = 'PoolLimitError'
    this.reason = reason
  }
}

/**
 * Which worker to run: `name` is the worker module's basename without extension, in the same directory as
 * the module whose import.meta.url is `moduleUrl`. From source (.ts: dev, tests) it runs through tsx; in the
 * production bundle every module is inlined into dist/main.js, so the worker is dist/<name>.js (build.mjs
 * bundles every src/**\/*.worker.ts there).
 */
export interface WorkerScript {
  moduleUrl: string
  name: string
}

export function resolveWorker(script: WorkerScript): { url: URL; execArgv?: string[] } {
  if (/\.ts$/.test(new URL(script.moduleUrl).pathname)) {
    const tsx = pathToFileURL(createRequire(script.moduleUrl).resolve('tsx')).href
    return { url: new URL(`./${script.name}.ts`, script.moduleUrl), execArgv: ['--import', tsx] }
  }
  const url = new URL(`./${script.name}.js`, script.moduleUrl)
  // Fail loudly: a missing bundle would otherwise surface as every job "crashing" (#155).
  if (!existsSync(fileURLToPath(url))) throw new Error(`worker bundle missing: ${fileURLToPath(url)} (rebuild with node apps/server/build.mjs)`)
  return { url }
}

export class BoundedWorkerPool<Req, Res> {
  private readonly idle: Worker[] = []
  /** Settles once the worker's serveWorker() is listening (WORKER_READY); idle workers are always ready. */
  private readonly ready = new WeakMap<Worker, Promise<void>>()
  private active = 0
  private readonly waiting: (() => void)[] = []
  private nextId = 1

  private readonly script: WorkerScript
  private readonly limits: PoolLimits

  constructor(script: WorkerScript, limits: PoolLimits) {
    this.script = script
    this.limits = limits
  }

  /** Run one job. `transfer` lists buffers to move (not copy) into the worker; the caller must not reuse them. */
  async run(payload: Req, transfer: Transferable[] = []): Promise<Res> {
    await this.acquire()
    try {
      return await this.runOnce(payload, transfer)
    } finally {
      this.release()
    }
  }

  /** Terminate every idle worker (tests, shutdown). */
  async close(): Promise<void> {
    const all = this.idle.splice(0)
    await Promise.all(all.map((w) => w.terminate()))
  }

  private acquire(): Promise<void> {
    if (this.active < this.limits.poolSize) {
      this.active++
      return Promise.resolve()
    }
    if (this.waiting.length >= this.limits.maxQueue) throw new PoolLimitError('busy', `${this.script.name}: queue full`)
    return new Promise((resolve) => this.waiting.push(resolve)) // the slot is handed over by release()
  }

  private release(): void {
    const next = this.waiting.shift()
    if (next) next()
    else this.active--
  }

  private spawn(): Worker {
    const { url, execArgv } = resolveWorker(this.script)
    const w = new Worker(url, { resourceLimits: this.limits.resourceLimits, ...(execArgv ? { execArgv } : {}) })
    w.once('exit', () => {
      const i = this.idle.indexOf(w)
      if (i >= 0) this.idle.splice(i, 1)
    })
    const startupMs = this.limits.startupMs ?? DEFAULT_STARTUP_MS
    const ready = new Promise<void>((resolve, reject) => {
      const settle = (err?: Error) => {
        clearTimeout(timer)
        w.off('message', onMessage)
        w.off('error', onError)
        w.off('exit', onExit)
        if (err) reject(err)
        else resolve()
      }
      const onMessage = (msg: unknown) => {
        if (msg === WORKER_READY) settle()
      }
      const onError = (err: Error) => settle(new PoolLimitError('startup', `${this.script.name}: worker failed to start: ${err.message}`))
      const onExit = (code: number) => settle(new PoolLimitError('startup', `${this.script.name}: worker exited during startup (${code})`))
      const timer = setTimeout(() => settle(new PoolLimitError('startup', `${this.script.name}: worker not ready after ${startupMs}ms`)), startupMs)
      w.on('message', onMessage)
      w.once('error', onError)
      w.once('exit', onExit)
    })
    ready.catch(() => {}) // observed by runOnce; never an unhandled rejection
    this.ready.set(w, ready)
    return w
  }

  private async runOnce(payload: Req, transfer: Transferable[]): Promise<Res> {
    const worker = this.idle.pop() ?? this.spawn()
    worker.ref()
    try {
      await this.ready.get(worker)
    } catch (err) {
      void worker.terminate()
      throw err
    }
    return this.dispatch(worker, payload, transfer)
  }

  /** Hand one job to a ready worker; the deadline starts now. */
  private dispatch(worker: Worker, payload: Req, transfer: Transferable[]): Promise<Res> {
    const id = this.nextId++
    return new Promise<Res>((resolve, reject) => {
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
      const fail = (reason: PoolLimitReason, detail: string) => () => reject(new PoolLimitError(reason, `${this.script.name}: ${detail}`))
      const onMessage = (msg: WorkerReply<Res> | typeof WORKER_READY) => {
        if (typeof msg === 'object' && msg.id === id) done(true, () => resolve(msg.result))
      }
      // ERR_WORKER_OUT_OF_MEMORY and other fatal worker errors: the job blew the heap cap or crashed.
      const onError = (err: Error) => done(false, fail('crashed', err.message))
      const onExit = (code: number) => done(false, fail('crashed', `worker exited (${code})`))
      const timer = setTimeout(() => done(false, fail('timeout', `deadline ${this.limits.deadlineMs}ms exceeded`)), this.limits.deadlineMs)
      worker.on('message', onMessage)
      worker.once('error', onError)
      worker.once('exit', onExit)
      try {
        worker.postMessage({ id, payload } satisfies WorkerRequest<Req>, transfer)
      } catch (err) {
        done(true, () => reject(err)) // payload not cloneable: a caller bug, the worker is untouched
      }
    })
  }
}
