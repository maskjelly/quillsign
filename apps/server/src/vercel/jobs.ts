import { getRequestListener } from '@hono/node-server'
import { handleSchedule } from '@vercel/schedules'
import { registeredJobs, runDueJobs, type Job } from '../platform/jobs'
import { boot } from './boot'

// Private Vercel Function invoked only by Vercel Schedules (schedule/v1beta trigger: no route, no public URL, no
// secret to manage). One function serves every schedule; the schedule's name picks the jobs (vercel.ts):
//   jobs-frequent  jobs with everyMs < 15 min (webhooks, bulk send, completion, expiry, stuck check, reminders)
//   jobs-hourly    15 min <= everyMs < 24 h (auth cleanup, retention, webhook log prune)
//   jobs-daily     everyMs >= 24 h (orphan sweep)
// A job never overlaps itself, within an instance or across instances (platform/jobs.ts runJobOnce: global lease in
// job_leases, STATE_STORE=db). Vercel delivers a schedule at least once and a crashed run is retried, so the jobs must
// stay idempotent, as they already are for repeated in-process ticks.

const MIN = 60_000
export const JOB_GROUPS: Record<string, (j: Job) => boolean> = {
  'jobs-frequent': (j) => j.everyMs < 15 * MIN,
  'jobs-hourly': (j) => j.everyMs >= 15 * MIN && j.everyMs < 24 * 60 * MIN,
  'jobs-daily': (j) => j.everyMs >= 24 * 60 * MIN,
}

/** The frequent group keeps ticking for this long, so second-scale jobs (webhooks, bulk send) drain their queue. */
const FREQUENT_WINDOW_MS = 45_000

const handler = handleSchedule(async (metadata) => {
  const { deps } = await boot()
  const pick = JOB_GROUPS[metadata.name]
  if (!pick) {
    deps.log.warn('unknown schedule; no jobs run', { schedule: metadata.name })
    return
  }
  const list = registeredJobs().filter(pick)
  const started = Date.now()
  deps.log.info('scheduled jobs start', { schedule: metadata.name, executionId: metadata.executionId, jobs: list.map((j) => j.name) })
  await runDueJobs(deps, list, { force: true })
  if (metadata.name === 'jobs-frequent') {
    const fast = list.filter((j) => j.everyMs <= MIN)
    while (Date.now() - started < FREQUENT_WINDOW_MS) {
      await new Promise((r) => setTimeout(r, 3_000))
      await runDueJobs(deps, fast)
    }
  }
  deps.log.info('scheduled jobs done', { schedule: metadata.name, executionId: metadata.executionId, ms: Date.now() - started })
})

export default getRequestListener((req) => handler(req))
