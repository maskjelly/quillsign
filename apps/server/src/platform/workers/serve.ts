import { parentPort } from 'node:worker_threads'

// Worker side of BoundedWorkerPool (bounded-pool.ts): one job at a time per worker, replies tagged by id.

/** Posted once by serveWorker when the worker's module graph has loaded and it listens for jobs. */
export const WORKER_READY = 'quillsign:worker-ready'

export interface WorkerRequest<Req> { id: number; payload: Req }
export interface WorkerReply<Res> { id: number; result: Res }

/**
 * Serve pool jobs in a worker thread. `handle` should encode expected failures in its result; anything it
 * throws is turned into a result by `onError`, so the worker stays alive for the next job.
 */
export function serveWorker<Req, Res>(handle: (payload: Req) => Promise<Res>, onError: (err: unknown) => Res): void {
  parentPort?.on('message', async (msg: WorkerRequest<Req>) => {
    let result: Res
    try {
      result = await handle(msg.payload)
    } catch (err) {
      result = onError(err)
    }
    parentPort!.postMessage({ id: msg.id, result } satisfies WorkerReply<Res>)
  })
  parentPort?.postMessage(WORKER_READY)
}
