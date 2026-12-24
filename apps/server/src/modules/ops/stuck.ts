import { and, eq, inArray, isNotNull } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import { envelopes, recipients } from '../envelopes/schema'
import { envelopeCompletions } from '../completion/schema'
import { allSignersSigned, completeEnvelope, MAX_COMPLETION_ATTEMPTS } from '../completion/service'
import { opsState } from './state'
import type { StuckEnvelope, StuckEnvelopeReport, StuckReason } from './types'

// Stuck-completion detection (task #194). An envelope is "completing" from the moment its last signer signs until
// completion publishes it (modules/completion: lease -> verify -> render -> publish), normally seconds. One that is
// still `sent` with every signer signed STUCK_ENVELOPE_MINUTES after the last signature is reported:
// a structured warning per envelope, a count on GET /api/admin/health and a boolean on the public /api/health.
// With retry on (the scheduled check), envelopes that completion may still attempt are nudged right away;
// gave_up and integrity_failed ones need an operator and are only reported.

const SAMPLE = 50
/** Upper bound of candidates read per check; there are normally none, so this only guards against a flood. */
const SCAN_LIMIT = 1000

export interface StuckCheckOptions {
  /** Start a completion attempt for retry_pending envelopes (default false). */
  retry?: boolean
  /** Log a warning per stuck envelope (default true). */
  log?: boolean
}

function reasonOf(row: { completionAttempts: number; leaseId: string | null; leaseUntil: Date | null; failure: string | null }, now: Date): StuckReason {
  if (row.failure) return 'integrity_failed'
  if (row.leaseId && row.leaseUntil && row.leaseUntil.getTime() > now.getTime()) return 'in_progress'
  if (row.completionAttempts >= MAX_COMPLETION_ATTEMPTS) return 'gave_up'
  return 'retry_pending'
}

export async function checkStuckEnvelopes(deps: Deps, opts: StuckCheckOptions = {}): Promise<StuckEnvelopeReport> {
  const now = deps.clock()
  const thresholdMinutes = deps.config.stuckEnvelopeMinutes
  const cutoff = now.getTime() - thresholdMinutes * 60_000

  const candidates = await deps.db
    .select({
      id: envelopes.id,
      workspaceId: envelopes.workspaceId,
      completionAttempts: envelopes.completionAttempts,
      leaseId: envelopeCompletions.leaseId,
      leaseUntil: envelopeCompletions.leaseUntil,
      failure: envelopeCompletions.failure,
      lastError: envelopeCompletions.lastError,
    })
    .from(envelopes)
    .leftJoin(envelopeCompletions, eq(envelopeCompletions.envelopeId, envelopes.id))
    .where(and(eq(envelopes.status, 'sent'), allSignersSigned(deps.db)))
    .limit(SCAN_LIMIT)

  const lastSigned = new Map<string, number>()
  if (candidates.length) {
    const signed = await deps.db
      .select({ envelopeId: recipients.envelopeId, signedAt: recipients.signedAt })
      .from(recipients)
      .where(and(inArray(recipients.envelopeId, candidates.map((c) => c.id)), eq(recipients.role, 'signer'), isNotNull(recipients.signedAt)))
    for (const s of signed) {
      const at = s.signedAt!.getTime()
      if (at > (lastSigned.get(s.envelopeId) ?? 0)) lastSigned.set(s.envelopeId, at)
    }
  }

  const stuck: StuckEnvelope[] = []
  for (const c of candidates) {
    const allSignedAt = lastSigned.get(c.id)
    if (allSignedAt === undefined || allSignedAt > cutoff) continue
    stuck.push({
      envelopeId: c.id,
      workspaceId: c.workspaceId,
      reason: reasonOf(c, now),
      allSignedAt: new Date(allSignedAt).toISOString(),
      stuckMinutes: Math.floor((now.getTime() - allSignedAt) / 60_000),
      completionAttempts: c.completionAttempts,
      lastError: c.lastError ?? null,
    })
  }
  stuck.sort((a, b) => b.stuckMinutes - a.stuckMinutes)

  const byReason: Record<StuckReason, number> = { retry_pending: 0, in_progress: 0, gave_up: 0, integrity_failed: 0 }
  for (const s of stuck) byReason[s.reason]++

  if (opts.log ?? true) {
    for (const s of stuck) {
      deps.log.warn('envelope stuck completing', {
        event: 'ops.envelope_stuck',
        envelopeId: s.envelopeId,
        workspaceId: s.workspaceId,
        reason: s.reason,
        stuckMinutes: s.stuckMinutes,
        thresholdMinutes,
        completionAttempts: s.completionAttempts,
        lastError: s.lastError,
      })
    }
  }

  let retried = 0
  if (opts.retry) {
    for (const s of stuck.filter((x) => x.reason === 'retry_pending')) {
      retried++
      try {
        const outcome = await completeEnvelope(deps, s.envelopeId)
        deps.log.info('stuck envelope completion retried', { event: 'ops.envelope_stuck_retry', envelopeId: s.envelopeId, outcome })
      } catch (err) {
        deps.log.error('stuck envelope completion retry failed', { event: 'ops.envelope_stuck_retry', envelopeId: s.envelopeId, err })
      }
    }
  }

  opsState(deps).stuckEnvelopes = stuck.length > 0
  return { checkedAt: now.toISOString(), thresholdMinutes, count: stuck.length, byReason, envelopes: stuck.slice(0, SAMPLE), retried }
}
