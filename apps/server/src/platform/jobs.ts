import { randomUUID } from 'node:crypto'
import { and, eq, isNull, lte, or, sql } from 'drizzle-orm'
import type { Deps } from './context'
import type { Db } from './db'
import { jobLeases } from './schema'

// Interval job runner (docs/ARCHITECTURE.md §2): expiry sweep, completion retry, later reminders.
// Modules register jobs in main.ts via registerJob(); each run is isolated (errors are logged, never thrown).

export interface Job {
  name: string
  everyMs: number
  run(deps: Deps): Promise<void>
}

// ---- Global leases (multi-instance) ----------------------------------------------------------------------------
// With several server instances (STATE_STORE=db: default on Vercel, or a self-hosted cluster) the in-process guards
// below do not stop two instances running the same job at once. Each run then first takes a lease on the job's
// job_leases row in one atomic upsert; only the instance that gets it runs the job. The lease outlives any run
// (Vercel functions stop at maxDuration 300 s) and is renewed while the job runs, so a crashed holder blocks the job
// for at most LEASE_TTL_MS. Release stamps last_finished_at, which keeps unforced runs to once per everyMs globally.
// Single-process deployments (STATE_STORE=memory) never touch the table.

/** Lease length; renewed every LEASE_TTL_MS / 3 while the job runs. Longer than a Vercel function may live (300 s). */
export const LEASE_TTL_MS = 6 * 60_000

/** One id per process, for logs; every run's holder adds a random suffix, so two runs never share a lease. */
const INSTANCE_ID = randomUUID().slice(0, 8)

export interface LeaseRequest {
  name: string
  holder: string
  now: number
  ttlMs?: number
  /** Refuse (return false) unless the last run finished at least this long ago; 0 = no interval check. */
  minGapMs?: number
}

/**
 * Take the lease on `name` for `holder` unless another holder's lease is live (or the last run finished less than
 * minGapMs ago). One statement, so two instances can never both get it.
 */
export async function tryAcquireJobLease(db: Db, req: LeaseRequest): Promise<boolean> {
  const { name, holder, now } = req
  const expiresAt = now + (req.ttlMs ?? LEASE_TTL_MS)
  const minGapMs = req.minGapMs ?? 0
  const due = minGapMs > 0 ? or(isNull(jobLeases.lastFinishedAt), lte(jobLeases.lastFinishedAt, now - minGapMs)) : undefined
  const rows = await db
    .insert(jobLeases)
    .values({ name, holder, expiresAt, acquiredAt: now, lastFinishedAt: null })
    .onConflictDoUpdate({
      target: jobLeases.name,
      set: { holder: sql`excluded.holder`, expiresAt: sql`excluded.expires_at`, acquiredAt: sql`excluded.acquired_at` },
      setWhere: and(lte(jobLeases.expiresAt, now), due),
    })
    .returning({ holder: jobLeases.holder })
  return rows.length === 1 && rows[0]!.holder === holder
}

/** Extend a lease this holder still has; false if it was lost (expired and taken over). */
export async function renewJobLease(db: Db, name: string, holder: string, now: number, ttlMs = LEASE_TTL_MS): Promise<boolean> {
  const rows = await db
    .update(jobLeases)
    .set({ expiresAt: now + ttlMs })
    .where(and(eq(jobLeases.name, name), eq(jobLeases.holder, holder)))
    .returning({ name: jobLeases.name })
  return rows.length === 1
}

/** End this holder's lease now and record when the run finished. No-op if the lease was lost meanwhile. */
export async function releaseJobLease(db: Db, name: string, holder: string, now: number): Promise<void> {
  await db
    .update(jobLeases)
    .set({ expiresAt: now, lastFinishedAt: now })
    .where(and(eq(jobLeases.name, name), eq(jobLeases.holder, holder)))
}

/** True when jobs must coordinate through job_leases (several instances may share the database). */
export function usesJobLeases(deps: Deps): boolean {
  return deps.config.stateStore === 'db'
}

/**
 * Run `job` under its global lease: skipped (resolves false) if another instance holds it, or, with minGapMs, if the
 * last run anywhere finished less than minGapMs ago. Errors of the job are logged, never thrown.
 */
export async function runLeased(
  deps: Deps,
  job: Job,
  opts: { minGapMs?: number; now?: () => number; ttlMs?: number } = {},
): Promise<boolean> {
  const now = opts.now ?? Date.now
  const ttlMs = opts.ttlMs ?? LEASE_TTL_MS
  const holder = `${INSTANCE_ID}:${randomUUID()}`
  let acquired: boolean
  try {
    acquired = await tryAcquireJobLease(deps.db, { name: job.name, holder, now: now(), ttlMs, minGapMs: opts.minGapMs })
  } catch (err) {
    deps.log.error('job lease failed', { job: job.name, err })
    return false
  }
  if (!acquired) return false
  const renew = setInterval(() => {
    renewJobLease(deps.db, job.name, holder, now(), ttlMs)
      .then((ok) => ok || deps.log.warn('job lease lost while running', { job: job.name }))
      .catch((err) => deps.log.warn('job lease renew failed', { job: job.name, err }))
  }, Math.max(1_000, Math.floor(ttlMs / 3)))
  renew.unref()
  try {
    await job.run(deps)
  } catch (err) {
    deps.log.error('job failed', { job: job.name, err })
  } finally {
    clearInterval(renew)
    await releaseJobLease(deps.db, job.name, holder, now()).catch((err) =>
      deps.log.warn('job lease release failed', { job: job.name, err }),
    )
  }
  return true
}

const jobs: Job[] = []

export function registerJob(job: Job) {
  if (jobs.some((j) => j.name === job.name)) throw new Error(`Job ${job.name} registered twice`)
  jobs.push(job)
}

export function registeredJobs(): readonly Job[] {
  return jobs
}

/**
 * Start all registered jobs; returns a stop function. Overlapping runs of the same job are skipped; with STATE_STORE=db
 * also across instances (runLeased). Each instance ticks on its own timer, so there the gap check is half an interval:
 * a lone instance still runs every tick (a run's duration would otherwise make it skip every other one), and N
 * instances together run a job at most about twice per interval, never at once.
 */
export function startJobs(deps: Deps, list: readonly Job[] = jobs): () => void {
  const leased = usesJobLeases(deps)
  const timers = list.map((job) => {
    let running = false
    const tick = async () => {
      if (running) return
      running = true
      try {
        if (leased) await runLeased(deps, job, { minGapMs: Math.floor(job.everyMs / 2) })
        else await job.run(deps)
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

// Serverless runner (Vercel): no long-lived timers. Each job runs on demand, at most one run of a job at a time
// per process, and at most once per its everyMs per process; a schedule invocation can force a run. With
// STATE_STORE=db (Vercel) the run also needs the job's global lease: at most one run at a time across instances,
// and unforced (after-request) runs at most once per everyMs across instances (last_finished_at).
const lastRunAt = new Map<string, number>()
const inFlight = new Map<string, Promise<void>>()

/**
 * Run `job` now unless it already runs in this process or ran less than everyMs ago (`force` skips the latter). In
 * lease mode it is also skipped while another instance runs it, and, unless forced, if a run anywhere finished less
 * than everyMs ago.
 */
export function runJobOnce(deps: Deps, job: Job, opts: { force?: boolean; now?: number } = {}): Promise<void> {
  const running = inFlight.get(job.name)
  if (running) return running
  const now = opts.now ?? Date.now()
  if (!opts.force && now - (lastRunAt.get(job.name) ?? 0) < job.everyMs) return Promise.resolve()
  lastRunAt.set(job.name, now)
  const run = usesJobLeases(deps)
    ? runLeased(deps, job, { minGapMs: opts.force ? 0 : job.everyMs }).then(() => undefined)
    : job.run(deps).catch((err) => deps.log.error('job failed', { job: job.name, err }))
  const p = run.finally(() => inFlight.delete(job.name))
  inFlight.set(job.name, p)
  return p
}

/** Run every job of `list` that is due in this process (see runJobOnce); resolves when they have all finished. */
export async function runDueJobs(deps: Deps, list: readonly Job[] = jobs, opts: { force?: boolean } = {}): Promise<void> {
  await Promise.all(list.map((job) => runJobOnce(deps, job, opts)))
}
