import {
  AppError,
  createEnvelopeFromTemplate,
  describeSendProblems,
  entitlementsFor,
  getMembershipRole,
  getTemplateRow,
  NO_REQUEST,
  senderSendProblems,
  users,
  type AuthContext,
  type Deps,
  type Job,
  type TemplateRow,
} from '@quillsign/server/plugin-api'
import type { BulkSendPauseReason, SendProblem } from '@quillsign/core'
import { and, asc, eq, inArray, isNull, lt, or } from 'drizzle-orm'
import { bulkSendRows, bulkSends, type BulkSendRecord, type BulkSendRowRecord } from './schema'
import { isBulkSendHeld, recordBulkEvent, SYSTEM } from './service'

// Background processing (task #60): turns pending rows into sent envelopes, one at a time, through the
// templates module (so every envelope rule, quota check and audit event applies). Safe with several server
// processes: a batch is leased before work starts, and every state change is conditional on the current state.

export const BULK_SEND_JOB = 'ee.bulk_send'
const LEASE_MS = 2 * 60_000
const DEFAULT_ROWS_PER_RUN = 50
const BATCHES_PER_RUN = 3

/** Errors that would fail every remaining row the same way: stop the batch instead of burning through it. */
const BATCH_FATAL = new Set(['send_blocked', 'invalid_state', 'not_found', 'forbidden'])

/**
 * Send problems about the sender rather than the envelope (task #174). The sender can fix these (e.g. verify
 * their email), so the batch pauses and resumes instead of failing; content problems stay batch-fatal.
 */
const SENDER_PROBLEMS = new Set<SendProblem['code']>(['email_not_verified'])
/** Pause message: an admin may read it too, so it names the creator's role rather than saying "you". */
const SENDER_UNVERIFIED_MESSAGE = 'The person who started this bulk send must verify their email address before the remaining envelopes can be sent.'

export interface ProcessOptions {
  /** Max envelopes created per call, across batches. */
  maxRows?: number
  /** Lease owner id (one per process). */
  owner?: string
}

export interface ProcessResult {
  batches: number
  sent: number
  failed: number
}

const processOwner = `worker_${crypto.randomUUID()}`

/** One job run: lease up to a few runnable batches and process their rows. */
export async function processBulkSends(deps: Deps, opts: ProcessOptions = {}): Promise<ProcessResult> {
  const owner = opts.owner ?? processOwner
  let budget = opts.maxRows ?? DEFAULT_ROWS_PER_RUN
  const result: ProcessResult = { batches: 0, sent: 0, failed: 0 }
  // Legacy plaintext access codes not yet migrated (task #231): send nothing until they are.
  if (isBulkSendHeld(deps)) return result
  const now = deps.clock()
  const candidates = await deps.db
    .select({ id: bulkSends.id })
    .from(bulkSends)
    .where(and(inArray(bulkSends.status, ['queued', 'processing']), or(isNull(bulkSends.leaseUntil), lt(bulkSends.leaseUntil, now))))
    .orderBy(asc(bulkSends.createdAt))
    .limit(BATCHES_PER_RUN)
  for (const { id } of candidates) {
    if (budget <= 0) break
    const batch = await lease(deps, id, owner)
    if (!batch) continue
    result.batches += 1
    try {
      const r = await processBatch(deps, batch, owner, budget)
      budget -= r.sent + r.failed
      result.sent += r.sent
      result.failed += r.failed
    } finally {
      await deps.db
        .update(bulkSends)
        .set({ leaseUntil: null, leaseOwner: null })
        .where(and(eq(bulkSends.id, id), eq(bulkSends.leaseOwner, owner)))
    }
  }
  return result
}

async function lease(deps: Deps, id: string, owner: string): Promise<BulkSendRecord | null> {
  const now = deps.clock()
  const [row] = await deps.db
    .update(bulkSends)
    .set({ leaseOwner: owner, leaseUntil: new Date(now.getTime() + LEASE_MS) })
    .where(
      and(
        eq(bulkSends.id, id),
        inArray(bulkSends.status, ['queued', 'processing']),
        or(isNull(bulkSends.leaseUntil), lt(bulkSends.leaseUntil, now)),
      ),
    )
    .returning()
  return row ?? null
}

/** Extend our lease on the batch; false when it expired and another worker took it over (stop: the batch is theirs). */
async function renewLease(deps: Deps, id: string, owner: string): Promise<boolean> {
  const rows = await deps.db
    .update(bulkSends)
    .set({ leaseUntil: new Date(deps.clock().getTime() + LEASE_MS) })
    .where(and(eq(bulkSends.id, id), eq(bulkSends.leaseOwner, owner)))
    .returning({ id: bulkSends.id })
  return rows.length === 1
}

/** Move a running batch to a new status; no-op when it was cancelled meanwhile. */
async function setBatchStatus(
  deps: Deps,
  batch: BulkSendRecord,
  patch: Partial<typeof bulkSends.$inferInsert> & { status: BulkSendRecord['status'] },
): Promise<boolean> {
  const updated = await deps.db
    .update(bulkSends)
    .set({ ...patch, updatedAt: deps.clock() })
    .where(and(eq(bulkSends.id, batch.id), inArray(bulkSends.status, ['queued', 'processing'])))
    .returning({ id: bulkSends.id })
  return updated.length > 0
}

async function stopBatch(deps: Deps, batch: BulkSendRecord, reason: string, code: string): Promise<void> {
  const now = deps.clock()
  if (!(await setBatchStatus(deps, batch, { status: 'failed', failureReason: reason, finishedAt: now }))) return
  const rows = await deps.db
    .update(bulkSendRows)
    .set({ status: 'cancelled', processedAt: now, errorCode: code, errorMessage: reason })
    .where(and(eq(bulkSendRows.bulkSendId, batch.id), eq(bulkSendRows.status, 'pending')))
    .returning({ id: bulkSendRows.id })
  await recordBulkEvent(deps, deps.db, { bulkSendId: batch.id, type: 'bulk_send.failed', actor: SYSTEM, data: { code, reason, cancelledRows: rows.length } })
}

async function pause(deps: Deps, batch: BulkSendRecord, reason: BulkSendPauseReason, message: string): Promise<void> {
  if (!(await setBatchStatus(deps, batch, { status: 'paused', pausedReason: reason }))) return
  await recordBulkEvent(deps, deps.db, { bulkSendId: batch.id, type: 'bulk_send.paused', actor: SYSTEM, data: { reason, message } })
}

async function finishIfDone(deps: Deps, batch: BulkSendRecord): Promise<boolean> {
  const [next] = await deps.db
    .select({ id: bulkSendRows.id })
    .from(bulkSendRows)
    .where(and(eq(bulkSendRows.bulkSendId, batch.id), inArray(bulkSendRows.status, ['pending', 'processing'])))
    .limit(1)
  if (next) return false
  const rows = await deps.db.select({ status: bulkSendRows.status }).from(bulkSendRows).where(eq(bulkSendRows.bulkSendId, batch.id))
  const sent = rows.filter((r) => r.status === 'sent').length
  const failed = rows.filter((r) => r.status === 'failed').length
  if (await setBatchStatus(deps, batch, { status: 'completed', finishedAt: deps.clock() })) {
    await recordBulkEvent(deps, deps.db, { bulkSendId: batch.id, type: 'bulk_send.completed', actor: SYSTEM, data: { sent, failed } })
  }
  return true
}

/** The batch creator, acting from the background (their name is on every envelope). null = may no longer send. */
async function creatorAuth(deps: Deps, batch: BulkSendRecord): Promise<AuthContext | null> {
  const role = await getMembershipRole(deps.db, batch.createdBy, batch.workspaceId)
  if (!role || role === 'viewer') return null
  const [user] = await deps.db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(eq(users.id, batch.createdBy)).limit(1)
  if (!user) return null
  return {
    userId: user.id,
    email: user.email,
    name: user.name,
    isInstanceAdmin: false,
    sessionId: null,
    csrfToken: null,
    apiKeyId: null,
    workspaceId: batch.workspaceId,
    role,
  }
}

async function processBatch(deps: Deps, batch: BulkSendRecord, owner: string, budget: number): Promise<{ sent: number; failed: number }> {
  const out = { sent: 0, failed: 0 }
  const now = deps.clock()
  if (batch.status === 'queued') {
    if (!(await setBatchStatus(deps, batch, { status: 'processing', startedAt: batch.startedAt ?? now }))) return out
    await recordBulkEvent(deps, deps.db, { bulkSendId: batch.id, type: 'bulk_send.started', actor: SYSTEM, data: { rows: batch.total } })
  }

  // A row left 'processing' belongs to a run that died mid-envelope (we hold the lease now). Its envelope may or
  // may not exist; never risk sending twice: report it for a manual check.
  await deps.db
    .update(bulkSendRows)
    .set({ status: 'failed', processedAt: now, errorCode: 'interrupted', errorMessage: 'Processing was interrupted. Check your envelopes before sending this row again.' })
    .where(and(eq(bulkSendRows.bulkSendId, batch.id), eq(bulkSendRows.status, 'processing')))

  const ent = await entitlementsFor(deps, batch.workspaceId)
  if (!ent.has('bulk_send')) {
    await pause(deps, batch, 'feature_locked', 'Bulk send is no longer included in the workspace plan.')
    return out
  }
  const auth = await creatorAuth(deps, batch)
  if (!auth) {
    await stopBatch(deps, batch, 'The person who started this bulk send can no longer send envelopes in this workspace.', 'forbidden')
    return out
  }
  // Checked before any row is claimed, so an unverified creator pauses the batch without touching its rows.
  const senderProblems = await senderSendProblems(deps, batch.createdBy)
  if (senderProblems.length) {
    await pause(deps, batch, 'send_blocked', SENDER_UNVERIFIED_MESSAGE)
    return out
  }
  let tpl: TemplateRow | null = await getTemplateRow(deps.db, batch.templateId).catch(() => null)
  if (tpl && (tpl.workspaceId !== batch.workspaceId || tpl.createdBy !== batch.createdBy)) tpl = null
  if (!tpl) {
    await stopBatch(deps, batch, 'The template was deleted, so the remaining rows cannot be sent.', 'not_found')
    return out
  }
  const limit = ent.limit('envelopes_per_month')

  while (budget > out.sent + out.failed) {
    // Renew before each row, so a slow previous row cannot let the lease lapse unnoticed; lost it: stop.
    if (!(await renewLease(deps, batch.id, owner))) break
    // Cancelled (or otherwise stopped) since the last row?
    const [current] = await deps.db.select({ status: bulkSends.status }).from(bulkSends).where(eq(bulkSends.id, batch.id)).limit(1)
    if (current?.status !== 'processing') break
    if (await finishIfDone(deps, batch)) break

    if (limit !== null && (await ent.usage('envelopes_per_month')) >= limit) {
      await pause(deps, batch, 'quota_exceeded', `The workspace reached its plan limit of ${limit} envelopes this month.`)
      break
    }

    const [row] = await deps.db
      .select()
      .from(bulkSendRows)
      .where(and(eq(bulkSendRows.bulkSendId, batch.id), eq(bulkSendRows.status, 'pending')))
      .orderBy(asc(bulkSendRows.rowNumber))
      .limit(1)
    if (!row) break // finishIfDone completes the batch on the next run
    const claimed = await deps.db
      .update(bulkSendRows)
      .set({ status: 'processing' })
      .where(and(eq(bulkSendRows.id, row.id), eq(bulkSendRows.status, 'pending')))
      .returning({ id: bulkSendRows.id })
    if (claimed.length === 0) break

    const outcome = await sendRow(deps, auth, tpl, batch, row)
    if (outcome.kind === 'sent') out.sent += 1
    else if (outcome.kind === 'failed') out.failed += 1
    if (outcome.kind === 'pause') {
      await pause(deps, batch, outcome.reason, outcome.message)
      break
    }
    if (outcome.kind === 'fatal') {
      out.failed += 1
      await stopBatch(deps, batch, outcome.message, outcome.code)
      break
    }
  }
  return out
}

type RowOutcome =
  | { kind: 'sent' }
  | { kind: 'failed' }
  | { kind: 'pause'; reason: BulkSendPauseReason; message: string }
  | { kind: 'fatal'; code: string; message: string }

async function sendRow(deps: Deps, auth: AuthContext, tpl: TemplateRow, batch: BulkSendRecord, row: BulkSendRowRecord): Promise<RowOutcome> {
  const d = row.data
  try {
    const envelopeId = await createEnvelopeFromTemplate(
      deps,
      auth,
      NO_REQUEST,
      tpl,
      {
        // Legacy rows (pre-#218, not yet migrated) may still carry a plaintext code; new rows carry only a verifier.
        recipients: d.recipients.map((r) => ({ roleId: r.roleId, name: r.name, email: r.email, ...(r.accessCode ? { accessCode: r.accessCode } : {}) })),
        title: d.title,
        ...(batch.subject !== null ? { subject: batch.subject } : {}),
        ...(batch.message !== null ? { message: batch.message } : {}),
        send: true,
      },
      {
        prefill: d.prefill,
        auditData: { bulkSendId: batch.id, bulkSendRow: row.rowNumber },
        accessCodeHashes: Object.fromEntries(d.recipients.filter((r) => !r.accessCode).map((r) => [r.roleId, r.accessCodeHash ?? null])),
      },
    )
    await deps.db
      .update(bulkSendRows)
      .set({ status: 'sent', envelopeId, processedAt: deps.clock(), errorCode: null, errorMessage: null })
      .where(and(eq(bulkSendRows.id, row.id), eq(bulkSendRows.status, 'processing')))
    return { kind: 'sent' }
  } catch (err) {
    const code = err instanceof AppError ? err.code : 'internal'
    // The templates module deletes the half-built draft on failure, so a failed row has no envelope.
    const pauseReason = pauseReasonOf(err)
    if (pauseReason) {
      // Fixable outside the batch (quota race with another sender, sender lost send rights mid-run):
      // put the row back so resume picks it up.
      await deps.db.update(bulkSendRows).set({ status: 'pending' }).where(and(eq(bulkSendRows.id, row.id), eq(bulkSendRows.status, 'processing')))
      return { kind: 'pause', reason: pauseReason, message: pauseReason === 'send_blocked' ? SENDER_UNVERIFIED_MESSAGE : (err as Error).message }
    }
    const message = rowErrorMessage(err)
    if (!(err instanceof AppError)) deps.log.error('bulk send row failed', { bulkSendId: batch.id, row: row.rowNumber, err })
    await deps.db
      .update(bulkSendRows)
      .set({ status: 'failed', processedAt: deps.clock(), errorCode: code, errorMessage: message })
      .where(and(eq(bulkSendRows.id, row.id), eq(bulkSendRows.status, 'processing')))
    if (BATCH_FATAL.has(code)) return { kind: 'fatal', code, message }
    return { kind: 'failed' }
  }
}

/** Row errors that pause the batch (row goes back to pending) instead of failing it. */
function pauseReasonOf(err: unknown): BulkSendPauseReason | null {
  if (!(err instanceof AppError)) return null
  if (err.code === 'quota_exceeded') return 'quota_exceeded'
  if (err.code === 'send_blocked' && Array.isArray(err.details) && (err.details as SendProblem[]).some((p) => SENDER_PROBLEMS.has(p.code))) {
    return 'send_blocked'
  }
  return null
}

/** What the sender reads on the row (and as the batch failureReason): the specific send problem, never the generic one. */
function rowErrorMessage(err: unknown): string {
  if (!(err instanceof AppError)) return 'Something went wrong while creating this envelope.'
  if (err.code === 'send_blocked' && Array.isArray(err.details)) return describeSendProblems(err.details as SendProblem[])
  return err.message
}

export const bulkSendJob: Job = {
  name: BULK_SEND_JOB,
  everyMs: 3_000,
  run: async (deps) => {
    await processBulkSends(deps)
  },
}
