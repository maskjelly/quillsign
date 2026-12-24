import { entitlementsFor, type Deps } from '@quillsign/server/plugin-api'
import { and, asc, eq, gt, isNull, lte, or } from 'drizzle-orm'
import { orgAuditEvents, orgAuditSinks } from '../schema'
import { toOrgAuditEvent } from '../service'
import { toSiemEvent, type Deliverer, type SinkRow } from './deliver'
import { sinkState } from './service'

// Streams org audit events to SIEM sinks (task #101). Per sink: events with seq > cursor_seq are sent in
// order, in batches; the cursor moves only after a successful delivery (at-least-once, receivers dedupe on
// event id). Failures back off exponentially (30 s … 1 h, jittered) and retry forever; the admin sees
// lastError / consecutiveFailures. A DB lease keeps two server processes from sending the same batch.

export const BATCH_SIZE = 100
/** Batches per sink per run, so one busy workspace cannot starve the others. */
const MAX_BATCHES_PER_RUN = 20
const LEASE_MS = 2 * 60_000
const BASE_BACKOFF_MS = 30_000
const MAX_BACKOFF_MS = 60 * 60_000
export const POLL_MS = 15_000

export function backoffMs(failures: number, rand = Math.random()): number {
  const raw = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** Math.max(0, failures - 1))
  return Math.round(raw * (0.8 + 0.4 * rand))
}

export interface DispatcherOptions {
  /** Deliver soon after events are recorded (debounced) and poll every POLL_MS. Off in tests. */
  auto: boolean
}

export function createDispatcher(deps: Deps, deliverer: Deliverer, opts: DispatcherOptions) {
  let timer: ReturnType<typeof setInterval> | null = null
  let running: Promise<void> | null = null
  let again = false
  let kickTimer: ReturnType<typeof setTimeout> | null = null

  async function deliverSink(sink: SinkRow): Promise<void> {
    let current = sink
    for (let i = 0; i < MAX_BATCHES_PER_RUN; i++) {
      const rows = await deps.db
        .select()
        .from(orgAuditEvents)
        .where(and(eq(orgAuditEvents.workspaceId, current.workspaceId), gt(orgAuditEvents.seq, current.cursorSeq)))
        .orderBy(asc(orgAuditEvents.seq))
        .limit(BATCH_SIZE)
      if (rows.length === 0) return
      const events = rows.map((r) => toSiemEvent(r.workspaceId, toOrgAuditEvent(r)))
      const res = await deliverer.deliver(current, events)
      const now = deps.clock()
      if (res.ok) {
        const lastSeq = rows[rows.length - 1]!.seq
        const [updated] = await deps.db
          .update(orgAuditSinks)
          .set({
            cursorSeq: lastSeq,
            lastDeliveredAt: now,
            consecutiveFailures: 0,
            nextAttemptAt: null,
            leaseUntil: new Date(now.getTime() + LEASE_MS),
          })
          // Guard on the cursor we read: a concurrent reset (re-created sink) is not overwritten.
          .where(and(eq(orgAuditSinks.id, current.id), eq(orgAuditSinks.cursorSeq, current.cursorSeq)))
          .returning()
        if (!updated) return
        current = updated
        if (rows.length < BATCH_SIZE) return
      } else {
        const failures = current.consecutiveFailures + 1
        await deps.db
          .update(orgAuditSinks)
          .set({
            consecutiveFailures: failures,
            lastError: res.error?.slice(0, 500) ?? 'Delivery failed.',
            lastErrorAt: now,
            nextAttemptAt: new Date(now.getTime() + backoffMs(failures)),
          })
          .where(eq(orgAuditSinks.id, current.id))
        deps.log.warn('org audit sink delivery failed', { sinkId: current.id, workspaceId: current.workspaceId, failures, error: res.error })
        return
      }
    }
  }

  /** Deliver every due sink (optionally only one workspace's). Safe to call concurrently. */
  async function runOnce(filter: { workspaceId?: string } = {}): Promise<void> {
    const now = deps.clock()
    const due = await deps.db
      .select({ id: orgAuditSinks.id, workspaceId: orgAuditSinks.workspaceId })
      .from(orgAuditSinks)
      .where(
        and(
          eq(orgAuditSinks.enabled, true),
          filter.workspaceId ? eq(orgAuditSinks.workspaceId, filter.workspaceId) : undefined,
          or(isNull(orgAuditSinks.nextAttemptAt), lte(orgAuditSinks.nextAttemptAt, now)),
        ),
      )
    const entitled = new Map<string, boolean>()
    for (const { id, workspaceId } of due) {
      try {
        if (!entitled.has(workspaceId)) entitled.set(workspaceId, (await entitlementsFor(deps, workspaceId)).has('org_audit_log'))
        // Streaming pauses (events keep accumulating behind the cursor) while the workspace is not entitled.
        if (!entitled.get(workspaceId)) continue
        const sink = await sinkState.claim(deps, id, now, new Date(now.getTime() + LEASE_MS))
        if (!sink) continue
        try {
          await deliverSink(sink)
        } finally {
          await sinkState.release(deps, id)
        }
      } catch (err) {
        deps.log.error('org audit sink run failed', { sinkId: id, err })
      }
    }
  }

  /** Serialise background runs; a kick during a run schedules one more. */
  function runInBackground() {
    if (running) {
      again = true
      return
    }
    running = runOnce()
      .catch((err) => deps.log.error('org audit dispatcher failed', { err }))
      .finally(() => {
        running = null
        if (again) {
          again = false
          runInBackground()
        }
      })
  }

  return {
    runOnce,
    /** New events were recorded; deliver shortly (debounced) when auto delivery is on. */
    kick(_workspaceId: string) {
      if (!opts.auto || kickTimer) return
      kickTimer = setTimeout(() => {
        kickTimer = null
        runInBackground()
      }, 250)
      kickTimer.unref?.()
    },
    start() {
      if (!opts.auto || timer) return
      timer = setInterval(runInBackground, POLL_MS)
      timer.unref?.()
    },
    stop() {
      if (timer) clearInterval(timer)
      if (kickTimer) clearTimeout(kickTimer)
      timer = null
      kickTimer = null
    },
  }
}

export type Dispatcher = ReturnType<typeof createDispatcher>
