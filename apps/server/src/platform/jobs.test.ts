import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Deps } from './context'
import { configureSqlite, createDb, schema, type DbHandle } from './db'
import { runJobOnce, runLeased, tryAcquireJobLease, type Job } from './jobs'
import { silentLogger } from './logger'
import { jobLeases } from './schema'
import { ensureSchema } from './schema-sync'

// Global job leases: with STATE_STORE=db two instances (two connections to one database here) never run a job at once.

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((r) => (resolve = r))
  return { promise, resolve }
}

function depsFor(h: DbHandle, stateStore: 'db' | 'memory' = 'db'): Deps {
  return { config: { stateStore }, db: h.db, log: silentLogger } as unknown as Deps
}

describe('job leases (multi-instance)', () => {
  let dir: string
  let a: DbHandle
  let b: DbHandle

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'qs-jobs-'))
    const url = `file:${path.join(dir, 'quillsign.db')}`
    a = createDb(url)
    await configureSqlite(a.client)
    await ensureSchema(a.db, schema, silentLogger)
    b = createDb(url)
    await configureSqlite(b.client)
  })
  afterEach(async () => {
    a.close()
    b.close()
    await rm(dir, { recursive: true, force: true })
  })

  it('runs a job on only one of two instances at a time', async () => {
    const gate = deferred()
    let runs = 0
    const job: Job = { name: 'probe', everyMs: 60_000, run: async () => void (runs++, await gate.promise) }
    const first = runLeased(depsFor(a), job)
    await new Promise((r) => setTimeout(r, 50)) // instance A holds the lease while its run is blocked
    expect(await runLeased(depsFor(b), job)).toBe(false)
    gate.resolve()
    expect(await first).toBe(true)
    expect(runs).toBe(1)
    // Released: B may run it now (no interval check requested).
    expect(await runLeased(depsFor(b), job)).toBe(true)
    expect(runs).toBe(2)
  })

  it('lets exactly one of two concurrent acquirers win', async () => {
    const now = Date.now()
    const results = await Promise.all([
      tryAcquireJobLease(a.db, { name: 'race', holder: 'a', now }),
      tryAcquireJobLease(b.db, { name: 'race', holder: 'b', now }),
    ])
    expect(results.filter(Boolean)).toHaveLength(1)
  })

  it('takes over an expired lease of a crashed instance, not a live one', async () => {
    const now = Date.now()
    await a.db.insert(jobLeases).values({ name: 'probe', holder: 'dead', expiresAt: now + 60_000, acquiredAt: now - 1_000 })
    let runs = 0
    const job: Job = { name: 'probe', everyMs: 1_000, run: async () => void runs++ }
    expect(await runLeased(depsFor(b), job)).toBe(false)
    await a.db.update(jobLeases).set({ expiresAt: now - 1 }).where(eq(jobLeases.name, 'probe'))
    expect(await runLeased(depsFor(b), job)).toBe(true)
    expect(runs).toBe(1)
    const [row] = await a.db.select().from(jobLeases).where(eq(jobLeases.name, 'probe'))
    expect(row!.holder).not.toBe('dead')
    expect(row!.lastFinishedAt).not.toBeNull()
    expect(row!.expiresAt).toBeLessThanOrEqual(Date.now())
  })

  it('keeps unforced runs to once per interval across instances; a forced (scheduled) run still goes', async () => {
    let runs = 0
    const job: Job = { name: 'interval', everyMs: 60_000, run: async () => void runs++ }
    await runJobOnce(depsFor(a), job)
    expect(runs).toBe(1)
    // Instance B has never run it in-process, but the global last_finished_at is recent.
    expect(await runLeased(depsFor(b), job, { minGapMs: job.everyMs })).toBe(false)
    expect(runs).toBe(1)
    await runJobOnce(depsFor(b), job, { force: true })
    expect(runs).toBe(2)
  })

  it('releases the lease when the job throws', async () => {
    const job: Job = { name: 'boom', everyMs: 1_000, run: async () => Promise.reject(new Error('boom')) }
    expect(await runLeased(depsFor(a), job)).toBe(true)
    expect(await runLeased(depsFor(b), job)).toBe(true)
  })

  it('renews the lease while a long job runs', async () => {
    const gate = deferred()
    const job: Job = { name: 'long', everyMs: 1_000, run: () => gate.promise }
    const run = runLeased(depsFor(a), job, { ttlMs: 3_000 }) // renews every 1 s
    await new Promise((r) => setTimeout(r, 50))
    const [before] = await a.db.select().from(jobLeases).where(eq(jobLeases.name, 'long'))
    await new Promise((r) => setTimeout(r, 1_300))
    const [after] = await a.db.select().from(jobLeases).where(eq(jobLeases.name, 'long'))
    expect(after!.expiresAt).toBeGreaterThan(before!.expiresAt)
    gate.resolve()
    await run
  })
})

describe('single-process jobs (STATE_STORE=memory)', () => {
  it('runs without touching the database and skips overlapping runs in-process', async () => {
    const gate = deferred()
    let runs = 0
    const job: Job = { name: 'mem-probe', everyMs: 60_000, run: async () => void (runs++, await gate.promise) }
    const deps = { config: { stateStore: 'memory' }, db: null, log: silentLogger } as unknown as Deps
    const p1 = runJobOnce(deps, job, { force: true })
    const p2 = runJobOnce(deps, job, { force: true })
    gate.resolve()
    await Promise.all([p1, p2])
    expect(runs).toBe(1)
    await runJobOnce(deps, job) // ran less than everyMs ago in this process
    expect(runs).toBe(1)
  })
})
