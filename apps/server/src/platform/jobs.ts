import type { Deps } from './context'

// Interval job runner (docs/ARCHITECTURE.md §2): expiry sweep, completion retry, later reminders.
// Modules register jobs in main.ts via registerJob(); each run is isolated (errors are logged, never thrown).

export interface Job {
  name: string
  everyMs: number
  run(deps: Deps): Promise<void>
}

const jobs: Job[] = []

export function registerJob(job: Job) {
  if (jobs.some((j) => j.name === job.name)) throw new Error(`Job ${job.name} registered twice`)
  jobs.push(job)
}

export function registeredJobs(): readonly Job[] {
  return jobs
}

/** Start all registered jobs; returns a stop function. Overlapping runs of the same job are skipped. */
export function startJobs(deps: Deps, list: readonly Job[] = jobs): () => void {
  const timers = list.map((job) => {
    let running = false
    const tick = async () => {
      if (running) return
      running = true
      try {
        await job.run(deps)
      } catch (err) {
        deps.log.error('job failed', { job: job.name, err })
      } finally {
        running = false
      }
    }
    const t = setInterval(tick, job.everyMs)
    t.unref()
    return t
  })
  return () => timers.forEach(clearInterval)
}
